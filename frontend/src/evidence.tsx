import { ArrowRight, Braces, CalendarClock, Check, ChevronRight, CircuitBoard, Cpu, FileCheck2, Fingerprint, GitCommitHorizontal, Network, SlidersHorizontal } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Evidence, Release } from '../../src/domain';
import type { Finding } from '../../src/engine/types';
import type { DecisionRecord } from '../../src/application/service';
import { Badge, Empty, Panel, SourceLink, formatDate, formatMeasurement, formatThreshold, rejectionLabels, stateLabels } from './ui';

export function DecisionBanner({ decision, onInspect, onRetest }: {
  decision: DecisionRecord;
  onInspect: () => void;
  onRetest: () => void;
}) {
  const verified = decision.findings.filter(item => item.state === 'pass').length;
  const blocking = decision.findings.filter(item => item.mandatory && (item.state === 'violation' || item.state === 'conflict')).length;
  const unresolved = decision.findings.filter(item => item.mandatory && item.state === 'missing').length;
  const contextIssue = decision.context.find(item => item.status !== 'ready');
  const summary = {
    BLOCKED: `${blocking} mandatory ${blocking === 1 ? 'check has' : 'checks have'} a policy violation or conflicting evidence.`,
    RETEST_REQUIRED: contextIssue?.detail ?? `${unresolved} mandatory ${unresolved === 1 ? 'check needs' : 'checks need'} current evidence.`,
    READY_FOR_HUMAN_APPROVAL: 'Current evidence satisfies all mandatory checks.',
    UNKNOWN: contextIssue?.detail ?? 'The run could not establish release readiness. Review its context and execution details.',
  }[decision.readiness];
  const primary = Boolean(decision.retest) && (decision.readiness === 'BLOCKED' || decision.readiness === 'RETEST_REQUIRED');

  return <section className={`decision-banner ${decision.readiness.toLowerCase()}`} aria-label="Current release decision">
    <div className="decision-lead">
      <p className="section-kicker">Release decision</p>
      <div className="decision-title"><Badge state={decision.readiness} /></div>
      <p>{summary}</p>
      <div className="decision-actions">
        {primary && <button className="button primary" onClick={onRetest}>Plan retests <ArrowRight size={16} aria-hidden="true" /></button>}
        <button className="button" onClick={onInspect}>{primary ? 'Review evidence' : 'Inspect decision'}</button>
      </div>
    </div>
    <dl className="signal-board" aria-label="Findings counts">
      <div><dt>Verified checks</dt><dd>{verified}<small> / {decision.findings.length}</small></dd></div>
      <div><dt>Blocking checks</dt><dd>{blocking}</dd></div>
      <div><dt>Missing evidence</dt><dd>{unresolved}</dd></div>
    </dl>
  </section>;
}

export function Overview({ release, decision, onFinding, onMatrix, onRetest, onAudit, onGraph }: {
  release: Release; decision: DecisionRecord; onFinding: (finding: Finding) => void;
  onMatrix: () => void; onRetest: () => void; onAudit: () => void; onGraph: () => void;
}) {
  const flags = decision.findings.filter(item => item.state !== 'pass')
    .sort((a, b) => Number(b.mandatory) - Number(a.mandatory) || rank(a) - rank(b));
  return <>
    <DecisionBanner decision={decision} onInspect={decision.retest && (decision.readiness === 'BLOCKED' || decision.readiness === 'RETEST_REQUIRED') ? onMatrix : onAudit} onRetest={onRetest} />
    <div className="overview-grid">
      <Panel title="Needs attention" subtitle="Review evidence gaps, conflicts and policy violations." className="findings-panel">
        {flags.length ? <div className="finding-list">{flags.map(finding => {
          const device = release.targets.find(item => item.id === finding.device)?.name ?? finding.device;
          const reasons = [...new Set(finding.rejected.filter(item => item.reason !== 'duplicate').map(item => rejectionLabels[item.reason]))];
          return <button key={finding.requirement} className="finding-row" onClick={() => onFinding(finding)}>
            <div className={`finding-symbol ${finding.state}`}><Fingerprint size={19} aria-hidden="true" /></div>
            <div className="finding-copy">
              <strong>{finding.name}</strong>
              <span>{device} <span aria-hidden="true">·</span> {finding.mandatory ? 'Required' : 'Advisory'}</span>
              {reasons.length > 0 && <span>{reasons.join(', ')}</span>}
            </div>
            <div className="finding-status"><Badge state={finding.state} />
              {finding.value !== undefined && <span>{formatMeasurement(finding.value, finding.rule.unit)} <span aria-label="against a threshold of">/</span> {formatThreshold(finding.rule)}</span>}
            </div>
            <ChevronRight size={16} className="row-chevron" aria-hidden="true" />
          </button>;
        })}</div> : decision.findings.length
          ? <Empty title="No checks need attention">Open the validation matrix to inspect evidence for each check.</Empty>
          : <Empty title="No evaluated findings">Open the decision audit to see why verification stopped.</Empty>}
      </Panel>
      <Panel title="Evidence path" subtitle="Artifacts, targets and the evidence used in this decision." className="topology-panel">
        <div className="topology" aria-label="Release dependency summary">
          <div className="topology-row"><div className="topology-icon"><Braces size={19} /></div><div><strong>{release.name}</strong><span>Pinned model, firmware and runtime</span></div></div>
          <div className="topology-row"><div className="topology-icon"><Cpu size={19} /></div><div><strong>{release.targets.length} {release.targets.length === 1 ? 'target profile' : 'target profiles'}</strong><span>Device-specific release constraints</span></div></div>
          <div className="topology-row"><div className="topology-icon"><FileCheck2 size={19} /></div><div><strong>{decision.findings.length} policy checks</strong><span>{decision.verification === 'agreed' ? 'Independent evaluator agreed' : 'See verification status in the audit'}</span></div></div>
        </div>
        <footer className="panel-footer"><button className="text-button" onClick={onGraph}>Explore provenance <ArrowRight size={15} aria-hidden="true" /></button></footer>
      </Panel>
    </div>
  </>;
}

function rank(item: Finding) {
  return ({ violation: 0, conflict: 1, missing: 2, pass: 3 })[item.state];
}

export function Matrix({ release, findings, onFinding }: {
  release: Release; findings: Finding[]; onFinding: (finding: Finding) => void;
}) {
  const [device, setDevice] = useState('all');
  const [filter, setFilter] = useState('all');
  const visible = findings.filter(item => (device === 'all' || item.device === device)
    && (filter === 'all' || (filter === 'attention' ? item.state !== 'pass' : item.state === filter)));
  return <Panel title="Validation matrix" subtitle="Policy outcomes and evidence for each deployment target." action={
    <div className="table-controls"><SlidersHorizontal aria-hidden="true" size={16} />
      <select className="select" aria-label="Target profile" value={device} onChange={event => setDevice(event.target.value)}>
        <option value="all">All targets</option>{release.targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select className="select" aria-label="Finding status" value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="all">All outcomes</option><option value="attention">Needs attention</option>
        {Object.entries(stateLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select>
    </div>
  }>
    {visible.length ? <div className="table-scroll" role="region" aria-label="Validation findings table" tabIndex={0}><table>
      <thead><tr><th>Requirement</th><th>Device</th><th>Policy</th><th>Observed</th><th>Outcome</th></tr></thead>
      <tbody>{visible.map(item => <tr key={item.requirement}>
        <td><button className="text-button table-link" onClick={() => onFinding(item)}>{item.name}</button><small>{item.mandatory ? 'Required' : 'Advisory'} · {item.rule.policyVersion}</small></td>
        <td>{release.targets.find(target => target.id === item.device)?.name ?? item.device}</td>
        <td>{item.rule.statistic} {formatThreshold(item.rule)}</td>
        <td className={item.state === 'violation' ? 'value-bad' : ''}>{formatMeasurement(item.value, item.rule.unit)}</td>
        <td><Badge state={item.state} /></td>
      </tr>)}</tbody></table>
    </div> : <Empty title="No checks match these filters">Choose another outcome or target profile.</Empty>}
  </Panel>;
}

export function EvidenceDetail({ finding, release, evidence }: {
  finding: Finding; release: Release; evidence: Evidence[];
}) {
  const device = release.targets.find(item => item.id === finding.device);
  const records = new Map(evidence.map(item => [item.id, item]));
  return <div className="detail">
    <div className="detail-summary"><Badge state={finding.state} /><span>{device?.name} · {finding.mandatory ? 'Required check' : 'Advisory check'}</span></div>
    <dl className="detail-facts"><div><dt>Policy limit</dt><dd>{finding.rule.statistic} {formatThreshold(finding.rule)}</dd></div>
      <div><dt>Observed</dt><dd>{formatMeasurement(finding.value, finding.rule.unit)}</dd></div>
      <div><dt>Policy version</dt><dd>{finding.rule.policyVersion}</dd></div>
      <div><dt>Minimum samples</dt><dd>{finding.rule.minSamples.toLocaleString()}</dd></div>
      <div><dt>Dataset</dt><dd>{finding.rule.dataset}</dd></div><div><dt>Freshness</dt><dd>{finding.rule.maxAgeHours} hours</dd></div>
    </dl>
    {finding.evidence.length > 0 && <><h3>Evidence used</h3>{finding.evidence.map(key =>
      <EvidenceRecord key={key} id={key} item={records.get(key)} expectedModel={device?.artifacts.model} />)}</>}
    {finding.rejected.length > 0 && <><h3>Excluded evidence</h3>{finding.rejected.map(item =>
      <EvidenceRecord key={item.id} id={item.id} item={records.get(item.id)} reason={rejectionLabels[item.reason]} expectedModel={device?.artifacts.model} />)}</>}
    {finding.evidence.length + finding.rejected.length === 0 && <p className="muted">This check has no observations in the current snapshot.</p>}
  </div>;
}

function EvidenceRecord({ id, item, reason, expectedModel }: {
  id: string; item?: Evidence; reason?: string; expectedModel?: string;
}) {
  return <details className="evidence-record">
    <summary><code>{id}</code>{reason && <span className="value-bad">{reason}</span>}</summary>
    {item ? <dl className="trace-details">
      <div><dt>Source</dt><dd>{item.source.kind} · {item.source.identifier}</dd></div>
      <div><dt>Observed</dt><dd>{formatDate(item.observedAt)} · {formatMeasurement(item.observation.value, item.observation.unit)} · {item.observation.samples} samples</dd></div>
      <div><dt>Execution</dt><dd>{item.run} · {item.test} {item.testVersion}</dd></div>
      <div><dt>Model SHA-256</dt><dd><code>{item.artifacts.model}</code></dd></div>
      {expectedModel && item.artifacts.model !== expectedModel &&
        <div><dt>Expected model</dt><dd><code>{expectedModel}</code></dd></div>}
      <div><dt>Firmware SHA-256</dt><dd><code>{item.artifacts.firmware}</code></dd></div>
      <div><dt>Runtime SHA-256</dt><dd><code>{item.artifacts.runtime}</code></dd></div>
      <div><dt>Commit</dt><dd><code>{item.artifacts.commit}</code></dd></div>
      <div><dt>Record SHA-256</dt><dd><code>{item.integrity}</code></dd></div>
    </dl> : <p className="muted">The record is absent from the current workspace export.</p>}
  </details>;
}

export function Graph({ release, decision, evidence, onFinding }: {
  release: Release; decision: DecisionRecord; evidence: Evidence[]; onFinding: (finding: Finding) => void;
}) {
  const [targetId, setTargetId] = useState(release.targets[0].id);
  const target = release.targets.find(item => item.id === targetId) ?? release.targets[0];
  const findings = decision.findings.filter(item => item.device === target.id);
  const count = useMemo(() => evidence.filter(item => item.release === release.id && item.device === target.id).length,
    [evidence, release.id, target.id]);
  const linked = decision.context.filter(item => item.ref);
  return <div className="stack">
    <Panel title="Evidence graph" subtitle="Follow the versioned dependency path from target to policy and observation." action={
      <select className="select" aria-label="Graph target profile" value={target.id} onChange={event => setTargetId(event.target.value)}>
        {release.targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    }>
      <div className="graph-strip">
        <div className="graph-node"><Network size={23} aria-hidden="true" /><span>Release candidate</span><strong>{release.name}</strong></div>
        <ArrowRight size={18} className="graph-arrow" aria-hidden="true" />
        <div className="graph-node"><CircuitBoard size={23} aria-hidden="true" /><span>Device target</span><strong>{target.name}</strong></div>
        <ArrowRight size={18} className="graph-arrow" aria-hidden="true" />
        <div className="graph-node"><FileCheck2 size={23} aria-hidden="true" /><span>Evaluation</span><strong>{findings.length} checks · {count} records</strong></div>
      </div>
      <div className="fingerprint-grid">
        {Object.entries(target.artifacts).map(([key, value]) => <details key={key} className="artifact">
          <summary>{key === 'commit' ? <GitCommitHorizontal size={15} /> : <Fingerprint size={15} />} <span>{key}</span> <code>{value.slice(0, 12)}</code></summary>
          <code>{value}</code>
        </details>)}
      </div>
    </Panel>
    <Panel title="Policy to observation" subtitle={`${target.name} · ${count} available ${count === 1 ? 'record' : 'records'}`}>
      {findings.length ? <div className="finding-list">{findings.map(item => <button key={item.requirement} className="finding-row" onClick={() => onFinding(item)}>
        <div className="finding-symbol"><CalendarClock size={18} aria-hidden="true" /></div>
        <div className="finding-copy"><strong>{item.name}</strong><span>{item.evidence.length} used · {item.rejected.length} excluded</span></div>
        <Badge state={item.state} /><ChevronRight size={16} className="row-chevron" aria-hidden="true" />
      </button>)}</div> : <Empty title="No evaluated findings for this target">Run a complete release check to populate the evidence graph.</Empty>}
    </Panel>
    {linked.length > 0 && <Panel title="Linked work">
      <ul className="plain-list">{linked.map((item, index) => <li key={`${item.source}-${index}`}><Check size={16} aria-hidden="true" /> <strong>{item.source}</strong><SourceLink reference={item.ref!} source={item.source} /><span>{item.detail}</span></li>)}</ul>
    </Panel>}
  </div>;
}
