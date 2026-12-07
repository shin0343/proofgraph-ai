import { z } from 'zod';
import { digest, evidenceRecord, id, intact, queryPlan, workspace, type Evidence, type Query, type Release, type Workspace } from '../domain';
import { EvidenceIndex, execute, type Explain } from '../engine';
import { retest, type Retest, type TestCandidate } from '../engine/retest';
import type { Finding, Readiness, ReleaseContext } from '../engine/types';
import { demoEvidence, demoWorkspace } from './demo';

export interface DecisionRecord {
  id: string;
  at: string;
  release: string;
  snapshot: string;
  source: 'demo' | 'upload';
  readiness: Readiness;
  verification: 'agreed' | 'optimized' | 'unavailable' | 'mismatch';
  budgeted: boolean;
  findings: Finding[];
  plan: Explain;
  retest: Retest | null;
  context: ReleaseContext[];
  query: Query;
  approval?: { at: string };
  evidenceGaps?: string[];
  impact?: { baseline: string; changed: { device: string; fields: string[] }[]; baselineReadiness: Readiness };
}

export interface State {
  source: DecisionRecord['source'];
  workspace: Workspace;
  audit: DecisionRecord[];
}

export interface Ports {
  load(): Promise<State | undefined>;
  save(state: State): Promise<void>;
  clear(): Promise<void>;
  context(release: Release): Promise<ReleaseContext[]>;
  claim(key: string): Promise<boolean>;
  createTask(args: { release: Release; test: TestCandidate; label: string }): Promise<string>;
  now?: () => number;
  readOnly?: boolean;
  recoverTask?(args: { release: Release; label: string }): Promise<string | undefined>;
}

const maxWorkspaceBytes = 170_000;
const encoder = new TextEncoder();
const decisionInput = z.strictObject({ decisionId: id });
const confirmInput = decisionInput.extend({ confirm: z.literal(true) });
const workspaceInput = z.strictObject({ workspace });
const evidenceInput = z.strictObject({ evidence: z.array(evidenceRecord).min(1).max(800) });
const noInput = z.strictObject({}).optional();

function checkSize(input: unknown) {
  if (encoder.encode(JSON.stringify(input) ?? '').length > maxWorkspaceBytes)
    throw new Error('Workspace payload exceeds the 170 KB size limit.');
}

function summary(state?: State) {
  return { source: state?.source ?? null, releases: state?.workspace.releases ?? [], audit: state?.audit ?? [], evidenceCount: state?.workspace.evidence.length ?? 0 };
}

function findRelease(state: State, key: string) {
  const release = state.workspace.releases.find(item => item.id === key);
  if (!release) throw new Error('Release is unavailable in this workspace.');
  return release;
}

function findDecision(state: State, key: string) {
  const decision = state.audit.find(item => item.id === key);
  if (!decision) throw new Error('Decision is unavailable in this audit.');
  return decision;
}

function snapshotOf(dataset: Workspace, context: ReleaseContext[]) {
  return digest({ dataset, context });
}

function compareTargets(current: Release, baseline: Release) {
  const before = new Map(baseline.targets.map(target => [target.id, target]));
  const after = new Map(current.targets.map(target => [target.id, target]));
  return [...new Set([...after.keys(), ...before.keys()])].flatMap(device => {
    const old = before.get(device);
    const next = after.get(device);
    if (!old || !next) return [{ device, fields: [next ? 'target added' : 'target removed'] }];
    const fields = Object.keys(next.artifacts).filter(key => {
      const field = key as keyof typeof next.artifacts;
      return next.artifacts[field] !== old.artifacts[field];
    });
    const oldRules = baseline.rules.filter(rule => rule.device === device);
    const newRules = current.rules.filter(rule => rule.device === device);
    if (digest(oldRules) !== digest(newRules)) fields.push('policies');
    return fields.length ? [{ device, fields }] : [];
  });
}

export function createService(ports: Ports) {
  const now = ports.now ?? Date.now;
  function saveAudit(state: State, audit: DecisionRecord[]) {
    // KVS caps values. Keep a bounded recent audit and trim large requests first.
    const bounded = audit.slice(0, 12);
    while (bounded.length > 1 && encoder.encode(JSON.stringify(bounded)).length > 57_000) bounded.pop();
    if (encoder.encode(JSON.stringify(bounded)).length > 57_000)
      throw new Error('This decision exceeds the audit limit. Reduce candidate rows or workspace size.');
    return ports.save({ ...state, audit: bounded });
  }

  async function resolveContext(release: Release, query: Query, evidence: Evidence[]): Promise<ReleaseContext[]> {
    if (!release.jiraIssue) return [];
    let configured: ReleaseContext[];
    try {
      configured = [...await ports.context(release)];
      for (const source of ['Jira', ...(release.graphPageId ? ['Teamwork Graph'] : [])] as ReleaseContext['source'][]) {
        if (!configured.some(item => item.source === source))
          configured.push({ source, status: 'incomplete', detail: 'Required release context is missing.' });
      }
      configured = configured.map(item => item.status === 'ready' && item.version
        && release.rules.some(rule => (!query.devices || query.devices.includes(rule.device))
          && (!query.policies || query.policies.includes(rule.id)) && rule.policyVersion !== item.version)
        ? { ...item, status: 'mismatch', detail: 'The active organizational policy differs from the release policy.' }
        : item);
    } catch {
      configured = [{ source: 'Jira', status: 'unavailable', detail: 'Release context could not be resolved.' }];
    }
    if (evidence.some(item => item.release === release.id && (item.source.kind === 'demo' || item.source.kind === 'synthetic'))) {
      configured.push({ source: 'Jira', status: 'incomplete', detail: 'Remove simulated evidence before approving a Jira-linked release.' });
    }
    return configured;
  }

  async function verify(state: State, query: Query, record = true): Promise<DecisionRecord> {
    const release = findRelease(state, query.release);
    if (query.operation === 'EXPLAIN_DECISION') {
      const saved = findDecision(state, query.decisionId!);
      if (saved.release !== release.id) throw new Error('Decision belongs to a different release.');
      return saved;
    }
    if (query.devices?.some(key => !release.targets.some(target => target.id === key))
       || query.policies?.some(key => !release.rules.some(rule => rule.id === key)))
      throw new Error('The query contains an unknown target or policy.');
    const time = now();
    const context = await resolveContext(release, query, state.workspace.evidence);
    const snapshot = snapshotOf(state.workspace, context);
    const index = new EvidenceIndex(state.workspace.evidence);
    const previousPlan = state.audit.find(item => item.release === query.release
      && digest([item.query.devices, item.query.policies]) === digest([query.devices, query.policies]))?.plan;
    const releaseRows = previousPlan?.candidates.find(candidate => candidate.strategy === 'release-index')?.rows;
    const ruleRows = previousPlan?.candidates.find(candidate => candidate.strategy === 'requirement-index')?.rows;
    const hint = releaseRows === undefined || ruleRows === undefined ? undefined : { releaseRows, ruleRows };
    const result = execute(index, release, query, time, { context, hint });
    const resultRetest = result.budgeted && result.findings.length && result.verification !== 'mismatch'
      && !context.some(item => item.status !== 'ready')
      ? retest(release, result.findings, query.budget.retestMinutes) : null;
    let impact: DecisionRecord['impact'];
    if (query.compareWith) {
      const previous = findRelease(state, query.compareWith);
      const baselineQuery = { ...query, release: previous.id, devices: undefined, policies: undefined };
      const baselineContexts = await resolveContext(previous, baselineQuery, state.workspace.evidence);
      const remainingRows = query.budget.maxRows - result.plan.scanned - result.plan.oracleRows
        - result.plan.validationRows - result.plan.oracleValidationRows;
      const baseline = execute(index, previous, {
        ...baselineQuery, budget: { ...query.budget, maxRows: remainingRows },
      }, time, { context: baselineContexts });
      impact = { baseline: previous.id, changed: compareTargets(release, previous), baselineReadiness: baseline.readiness };
    }
    const at = new Date(time).toISOString();
    const decision: DecisionRecord = {
      id: digest({ snapshot, query, at }).slice(0, 28), at, release: release.id, snapshot, source: state.source,
      ...result, context, query, retest: resultRetest, impact,
      ...(query.operation === 'FIND_MISSING_EVIDENCE' ? {
        evidenceGaps: result.findings.filter(finding => finding.state === 'missing' || finding.state === 'conflict')
          .map(finding => finding.requirement),
      } : {}),
    };
    if (record && !ports.readOnly) {
      decision.approval = state.audit.find(item => item.id === decision.id)?.approval;
      await saveAudit(state, [decision, ...state.audit.filter(item => item.id !== decision.id)]);
    }
    return decision;
  }

  async function appendEvidence(state: State, records: Evidence[]) {
    const rows = new Map(state.workspace.evidence.map(item => [item.id, item]));
    for (const item of records) {
      if (!intact(item)) throw new Error('Evidence integrity check failed.');
      const previous = rows.get(item.id);
      if (previous && previous.integrity !== item.integrity)
        throw new Error('An evidence identifier already belongs to different content. Use a new run identifier.');
      rows.set(item.id, item);
    }
    const combined = workspace.parse({ ...state.workspace, evidence: [...rows.values()] });
    checkSize(combined);
    const next = { ...state, workspace: combined };
    await ports.save(next);
    return summary(next);
  }

  function preview(state: State, decision: DecisionRecord) {
    const release = findRelease(state, decision.release);
    const tests = decision.retest?.tests ?? [];
    const stale = snapshotOf(state.workspace, decision.context) !== decision.snapshot;
    const available = state.source === 'upload' && !!release.jiraIssue && !!decision.retest?.mandatoryCovered
      && !!tests.length && !stale && decision.verification === 'agreed'
      && decision.query.operation === 'VERIFY_RELEASE' && !decision.query.devices && !decision.query.policies && !decision.query.sources;
    const reason = stale ? 'Workspace changed. Verify the release again.'
      : 'An uploaded Jira-linked release needs a current, independently checked full retest plan.';
    return { available, reason: available ? undefined : reason, release: release.id, tests };
  }

  const allowed = new Set(['hydrate', 'loadDemo', 'verify', 'importWorkspace', 'importEvidence', 'exportWorkspace',
    'reset', 'approveDecision', 'previewTasks', 'createTasks', 'applyDemoCorrection']);
  return {
    async call(method: string, payload?: unknown) {
      if (!allowed.has(method)) throw new Error('Unsupported operation.');
      if (ports.readOnly && method !== 'verify') throw new Error('This client can only read release verification results.');
      const state = await ports.load();
      if (method === 'hydrate') { noInput.parse(payload); return summary(state); }
      if (method === 'reset') { noInput.parse(payload); await ports.clear(); return summary(); }
      if (method === 'loadDemo') {
        noInput.parse(payload);
        if (state?.source === 'upload') throw new Error('Export or reset your imported workspace before opening the demo.');
        const next: State = { source: 'demo', workspace: demoWorkspace(now()), audit: [] };
        await ports.save(next);
        return summary(next);
      }
      if (method === 'importWorkspace') {
        checkSize(payload);
        const { workspace: dataset } = workspaceInput.parse(payload);
        if (!dataset.evidence.every(intact)) throw new Error('Evidence integrity check failed.');
        const next: State = { source: 'upload', workspace: dataset, audit: [] };
        await ports.save(next);
        return summary(next);
      }
      if (!state) throw new Error('Open the demo or import a release workspace first.');
      if (method === 'exportWorkspace') { noInput.parse(payload); return state.workspace; }
      if (method === 'verify') return verify(state, queryPlan.parse(payload));
      if (method === 'importEvidence') {
        checkSize(payload);
        const { evidence } = evidenceInput.parse(payload);
        return appendEvidence(state, evidence);
      }
      if (method === 'applyDemoCorrection') {
        const { release: releaseId } = z.strictObject({ release: id }).parse(payload);
        if (state.source !== 'demo') throw new Error('Sample corrections are available in the demo workspace.');
        const release = findRelease(state, releaseId);
        const generated = demoEvidence(release, now());
        if (!generated.length) throw new Error('This demo release has no sample retest evidence.');
        const existing = new Set(state.workspace.evidence.map(item => item.id));
        const newRecords = generated.filter(item => !existing.has(item.id));
        return newRecords.length ? appendEvidence(state, newRecords) : summary(state);
      }
      const { decisionId } = (method === 'createTasks' ? confirmInput : decisionInput).parse(payload);
      const decision = findDecision(state, decisionId);
      if (method === 'previewTasks') return preview(state, decision);
      if (method === 'approveDecision') {
        if (decision.query.operation !== 'VERIFY_RELEASE' || decision.readiness !== 'READY_FOR_HUMAN_APPROVAL')
          throw new Error('Only a ready full release verification may be approved.');
        const current = await verify(state, decision.query, false);
        if (current.snapshot !== decision.snapshot || current.readiness !== 'READY_FOR_HUMAN_APPROVAL')
          throw new Error('Conditions changed. Verify the release again before approving.');
        if (decision.approval) return decision;
        const approved = { ...decision, approval: { at: new Date(now()).toISOString() } };
        await saveAudit(state, state.audit.map(item => item.id === decisionId ? approved : item));
        return approved;
      }
      const taskPreview = preview(state, decision);
      if (!taskPreview.available) throw new Error(taskPreview.reason);
      const fresh = await verify(state, decision.query, false);
      if (fresh.snapshot !== decision.snapshot || fresh.verification !== 'agreed'
        || digest(fresh.retest) !== digest(decision.retest))
        throw new Error('The retest plan changed. Review a fresh verification.');
      const release = findRelease(state, decision.release);
      const issueKeys: string[] = [];
      for (const test of taskPreview.tests) {
        const label = 'pg-retest-' + digest({ jiraIssue: release.jiraIssue, target: release.targets, rules: release.rules, snapshot: decision.snapshot, test }).slice(0, 36);
        if (!await ports.claim(label)) {
          const previous = await ports.recoverTask?.({ release, label });
          if (!previous) throw new Error('A prior Jira attempt is pending or uncertain. Check Jira for label ' + label + ' before retrying.');
          issueKeys.push(previous);
          continue;
        }
        issueKeys.push(await ports.createTask({ release, test, label }));
      }
      return { issueKeys };
    },
  };
}
