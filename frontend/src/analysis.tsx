import { useState } from 'react';
import { Check, CircleAlert, ClipboardCheck, Clock3, Gauge, GitCompareArrows, ListChecks, Plus } from 'lucide-react';
import type { Release } from '../../src/domain';
import type { DecisionRecord } from '../../src/application/service';
import type { Strategy } from '../../src/engine/index';
import { Badge, Empty, Panel, SourceLink, formatDate, formatDuration } from './ui';

const strategyNames: Record<Strategy, string> = {
  'full-scan': 'Full scan', 'release-index': 'Release index', 'requirement-index': 'Requirement index',
};

const number = new Intl.NumberFormat('en-US');

export function QueryPlan({ decision }: { decision: DecisionRecord }) {
  const plan = decision.plan;
  const peak = Math.max(Number.EPSILON, ...plan.candidates.map(item => item.estimatedMs));
  return <div className="stack">
    <Panel title="Query plan explorer" subtitle="Compare the estimated cost of equivalent evidence retrieval plans.">
      <div className="plan-highlight">
        <div className="tile-icon"><Gauge size={23} aria-hidden="true" /></div>
        <div><span>Selected physical plan</span><strong>{strategyNames[plan.selected]}</strong>
          <p>{plan.adapted ? `Replanned from ${strategyNames[plan.initial]} after refreshing candidate counts.` : 'Lowest estimated cost for the current evidence snapshot.'}</p>
        </div>
      </div>
      <div className="table-scroll" role="region" aria-label="Candidate execution plans" tabIndex={0}><table>
        <thead><tr><th>Strategy</th><th>Candidate rows</th><th>Index lookups</th><th>Estimated cost</th></tr></thead>
        <tbody>{plan.candidates.map(item => <tr key={item.strategy}>
          <td><strong>{strategyNames[item.strategy]}</strong>{item.strategy === plan.selected && <span className="selected-chip">Selected</span>}</td>
          <td>{number.format(item.rows)}</td><td>{number.format(item.lookups)}</td>
          <td><div className="cost-cell"><meter className={item.strategy === plan.selected ? 'cost-track chosen' : 'cost-track'} min={0} max={peak} value={item.estimatedMs} aria-hidden="true" /><strong>{formatDuration(item.estimatedMs)}</strong></div></td>
        </tr>)}</tbody>
      </table></div>
    </Panel>
    <div className="overview-grid">
      <Panel title="Logical plan" subtitle="Operations for this evaluation.">
        <ol className="logical-plan">{plan.logical.map(item => <li key={item}>{item}</li>)}</ol>
      </Panel>
      <Panel title="Observed execution" subtitle="Local engine timing and rows examined.">
        <dl className="audit-facts"><div><dt>Elapsed engine time</dt><dd>{formatDuration(plan.elapsedMs)}</dd></div>
          <div><dt>Evidence rows examined</dt><dd>{number.format(plan.scanned)}</dd></div>
          <div><dt>Rows validated</dt><dd>{number.format(plan.validationRows)}</dd></div>
          <div><dt>Reference scan row visits</dt><dd>{number.format(plan.oracleRows)}</dd></div>
          <div><dt>Reference validation rows</dt><dd>{number.format(plan.oracleValidationRows)}</dd></div>
          <div><dt>Budget met</dt><dd>{decision.budgeted ? 'Yes' : 'No'}</dd></div>
        </dl>
      </Panel>
    </div>
  </div>;
}

export function RetestPlan({ release, decision, busy, onRecalculate, onPreview, onDemo, onImport }: {
  release: Release; decision: DecisionRecord; busy: boolean; onRecalculate: (minutes: number) => void;
  onPreview: () => void; onDemo?: () => void; onImport: () => void;
}) {
  const plan = decision.retest;
  const [budget, setBudget] = useState(String(plan?.budget ?? decision.query.budget.retestMinutes));
  const validBudget = budget !== '' && Number.isInteger(Number(budget)) && Number(budget) >= 0 && Number(budget) <= 1440;
  const required = decision.findings.filter(item => item.mandatory && item.state !== 'pass');
  const missing = plan?.uncovered.map(key => release.rules.find(rule => rule.id === key)?.name ?? key) ?? [];
  return <div className="stack">
    <Panel title="Retest planner" subtitle="Fit mandatory evidence coverage into the available test time." action={
      <form className="budget-form" onSubmit={event => { event.preventDefault(); if (validBudget) onRecalculate(Number(budget)); }}>
        <label htmlFor="retest-budget">Budget (minutes)</label><input id="retest-budget" type="number" min={0} max={1440} step={1} required value={budget} onChange={event => setBudget(event.target.value)} />
        <button className="button" disabled={busy || !validBudget} type="submit">Recalculate</button>
      </form>
    }>
      {!plan ? <Empty title="Retest planning is unavailable">Check the decision audit for incomplete verification or context that needs attention.</Empty>
        : <><div className={`retest-banner ${plan.mandatoryCovered ? 'feasible' : 'infeasible'}`}>
          {plan.mandatoryCovered ? <ClipboardCheck size={23} aria-hidden="true" /> : <CircleAlert size={23} aria-hidden="true" />}
          <div><strong>{plan.mandatoryCovered ? (required.length ? 'Mandatory coverage fits the budget' : 'No mandatory checks need retesting') : 'Mandatory coverage is infeasible'}</strong>
            <p>{plan.mandatoryCovered ? `${plan.minutes} of ${plan.budget} minutes allocated`
              : plan.minimumMandatoryMinutes === null ? 'Available tests cannot cover every mandatory check.'
                : `Mandatory coverage takes at least ${plan.minimumMandatoryMinutes} minutes. The budget is ${plan.budget} minutes.`}</p>
          </div>
        </div>
        {plan.tests.length > 0 && <ul className="test-list">{plan.tests.map(test => <li key={test.id}>
          <div className="tile-icon"><ListChecks size={18} aria-hidden="true" /></div>
          <div><strong>{test.name}</strong><p>Covers {test.covers.map(id => release.rules.find(rule => rule.id === id)?.name ?? id).join(', ')}</p></div>
          <span className="time-pill"><Clock3 size={15} aria-hidden="true" />{test.minutes} min</span>
        </li>)}</ul>}
        {missing.length > 0 && <div className="uncovered"><h3>Uncovered checks</h3><ul>{missing.map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}</ul></div>}
        {plan.alternative && <details className="alternative"><summary>Compare with exact search</summary>
          <p>{plan.alternative.tests.map(item => item.name).join(', ')} · {plan.alternative.minutes} minutes</p>
          <p>Weighted coverage gap {plan.optimalityGap ?? 'unavailable'}</p>
        </details>}
        {plan.mandatoryCovered && plan.tests.length > 0 && <footer className="panel-footer"><button className="button primary" onClick={onPreview} disabled={busy}>Preview Jira tasks</button></footer>}
        </>}
    </Panel>
    <Panel title="Retest results" subtitle="Import versioned observations, then run verification again.">
      <div className="panel-footer action-group">
        <button className="button" onClick={onImport} disabled={busy}><Plus size={16} aria-hidden="true" /> Import evidence</button>
        {onDemo && <button className="button" onClick={onDemo} disabled={busy}>Apply sample retest evidence</button>}
      </div>
    </Panel>
  </div>;
}

export function Audit({ release, decision, history, busy, onApproval, onInspect }: {
  release: Release; decision?: DecisionRecord; history: DecisionRecord[]; busy: boolean;
  onApproval: () => void; onInspect: (decision: DecisionRecord) => void;
}) {
  return <div className="stack">
    <Panel title="Decision audit" subtitle="Review recorded runs and their evidence snapshot.">
      {decision ? <>
        <div className="audit-top"><Badge state={decision.readiness} /><span>{formatDate(decision.at)}</span>
          <span>{decision.approval ? 'Human approval recorded' : 'Awaiting human review'}</span>
        </div>
        <dl className="audit-facts">
          <div><dt>Decision</dt><dd><code>{decision.id}</code></dd></div>
          <div><dt>Snapshot SHA-256</dt><dd><code>{decision.snapshot}</code></dd></div>
          <div><dt>Operation</dt><dd>{decision.query.operation.toLowerCase().replaceAll('_', ' ')}</dd></div>
          <div><dt>Independent verification</dt><dd>{({
            agreed: 'Reference evaluator agreed', mismatch: 'Reference evaluator disagreed', optimized: 'Optimized evaluation only', unavailable: 'Verification unavailable',
          })[decision.verification]}</dd></div>
          <div><dt>Input evidence references</dt><dd>{new Set(decision.findings.flatMap(item => item.evidence)).size}</dd></div>
          <div><dt>Policy versions</dt><dd>{[...new Set(decision.findings.map(item => item.rule.policyVersion))].join(', ') || 'Unavailable'}</dd></div>
          <div><dt>Human approval</dt><dd>{decision.approval ? formatDate(decision.approval.at) : 'Pending'}</dd></div>
        </dl>
        {decision.readiness === 'READY_FOR_HUMAN_APPROVAL' && decision.query.operation === 'VERIFY_RELEASE' && !decision.approval && <footer className="panel-footer">
          <button className="button primary" disabled={busy} onClick={onApproval}><Check size={16} aria-hidden="true" /> Record human approval</button></footer>}
      </> : <Empty title="Choose a recorded decision">Run a verification or select an earlier result below.</Empty>}
    </Panel>
    {decision?.impact && <Panel title="Release comparison" subtitle={`Baseline ${decision.impact.baseline} · ${release.name}`}>
      <div className="audit-top"><span>Baseline decision</span><Badge state={decision.impact.baselineReadiness} /></div>
      {decision.impact.changed.length > 0 ? <ul className="plain-list">{decision.impact.changed.map(item => <li key={item.device}>
        <GitCompareArrows size={18} aria-hidden="true" /><strong>{release.targets.find(target => target.id === item.device)?.name ?? item.device}</strong>
        <span>{item.fields.join(', ')}</span>
      </li>)}</ul> : <Empty title="Identical target artifacts">Every pinned artifact is unchanged for the compared targets.</Empty>}
    </Panel>}
    {decision && <Panel title="Organizational context" subtitle="Jira and Teamwork Graph facts attached to this run.">
      {decision.context.length ? <ul className="plain-list context-list">{decision.context.map((item, index) =>
        <li key={`${item.source}-${index}`}><div><strong>{item.source}</strong><span className="context-state">{item.status.replaceAll('_', ' ')}</span></div>
          <p>{item.detail}</p>{item.version && <code>{item.version}</code>}
          {item.ref && <SourceLink reference={item.ref} source={item.source} />}</li>)}</ul> : <Empty title="No live work linked">This release uses evidence from its workspace.</Empty>}
    </Panel>}
    <Panel title="Decision history" subtitle={`${release.name} · ${history.length} recorded ${history.length === 1 ? 'run' : 'runs'}`}>
      {history.length ? <div className="table-scroll" role="region" aria-label="Recorded decisions" tabIndex={0}><table>
        <thead><tr><th>Recorded</th><th>Evaluation</th><th>Decision</th><th>Approval</th></tr></thead>
        <tbody>{history.map(item => <tr key={item.id}><td><button className="text-button table-link" onClick={() => onInspect(item)}>{formatDate(item.at)}</button><small><code>{item.id}</code></small></td>
          <td>{item.query.operation.toLowerCase().replaceAll('_', ' ')}</td><td><Badge state={item.readiness} /></td>
          <td>{item.approval ? 'Recorded' : 'Pending'}</td></tr>)}</tbody>
      </table></div> : <Empty title="No recorded decisions">Run verification to create the first decision.</Empty>}
    </Panel>
  </div>;
}
