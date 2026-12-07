import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createService, type DecisionRecord, type Ports, type State } from '../src/application/service';
import { demoWorkspace, demoEvidence } from '../src/application/demo';
import { digest, seal, type Workspace } from '../src/domain';

let time = Date.parse('2026-12-01T18:00:00Z');
function setup(extra: Partial<Ports> = {}) {
  let state: State | undefined;
  const claims = new Set<string>();
  const service = createService({
    async load() { return state && structuredClone(state); },
    async save(value) { state = structuredClone(value); },
    async clear() { state = undefined; },
    async context() { return []; },
    async claim(key) { if (claims.has(key)) return false; claims.add(key); return true; },
    async createTask() { throw new Error('unavailable'); },
    now: () => time,
    ...extra,
  });
  return service;
}
const request = { operation: 'VERIFY_RELEASE', release: 'vision-2.4', budget: { maxRows: 150_000, retestMinutes: 60 }, verification: 'independent' };
function live(dataset: Workspace) {
  dataset.releases[0].jiraIssue = 'EDGE-4';
  dataset.evidence = dataset.evidence.map(item => seal({ ...item, source: { ...item.source, kind: 'imported' } }));
  return dataset;
}

test('same service drives a demo from blocked to ready and records a separate approval', async () => {
  const service = setup();
  await service.call('loadDemo');
  const first = await service.call('verify', request) as DecisionRecord;
  const ws = await service.call('exportWorkspace') as Workspace;
  await service.call('importEvidence', { evidence: demoEvidence(ws.releases[0], time) });
  await assert.rejects(service.call('approveDecision', { decisionId: first.id }), /Only a ready/);
  const verified = await service.call('verify', request) as DecisionRecord;
  assert.equal(verified.readiness, 'READY_FOR_HUMAN_APPROVAL');
  const approved = await service.call('approveDecision', { decisionId: verified.id }) as DecisionRecord;
  assert.ok(approved.approval?.at);
  await service.call('reset');
  await assert.rejects(service.call('verify', request), /Open the demo/);
});

test('catches evidence ID reuse, bad fingerprints, unknown scopes and stale approval', async () => {
  const service = setup();
  const dataset = demoWorkspace(time);
  await service.call('importWorkspace', { workspace: dataset });
  const item = dataset.evidence[0];
  await assert.rejects(service.call('importEvidence', { evidence: [seal({ ...item, observedAt: new Date(time).toISOString() })] }), /different content/);
  await assert.rejects(service.call('importEvidence', { evidence: [{ ...item, integrity: digest('tampered') }] }), /integrity/);
  await assert.rejects(service.call('verify', { ...request, devices: ['unknown'] }), /unknown target/);
  const feasible = await service.call('verify', { ...request, release: 'vision-2.3' }) as DecisionRecord;
  assert.equal(feasible.readiness, 'READY_FOR_HUMAN_APPROVAL');
  time += 8 * 24 * 3_600_000;
  try {
    await assert.rejects(service.call('approveDecision', { decisionId: feasible.id }), /Conditions changed/);
  } finally { time -= 8 * 24 * 3_600_000; }
});

test('organizational context changes the outcome and disables unsafe side effects', async () => {
  let current = 'v2';
  const service = setup({
    async context() { return [{ source: 'Jira', status: 'ready', detail: 'Visible release context', version: current },
      { source: 'Teamwork Graph', status: 'ready', detail: 'Visible requirement', version: current }]; },
  });
  const dataset = demoWorkspace(time);
  dataset.evidence.push(...demoEvidence(dataset.releases[0], time));
  live(dataset).releases[0].graphPageId = '123';
  await service.call('importWorkspace', { workspace: dataset });
  const good = await service.call('verify', request) as DecisionRecord;
  assert.equal(good.readiness, 'READY_FOR_HUMAN_APPROVAL');
  current = 'v3';
  const changed = await service.call('verify', request) as DecisionRecord;
  assert.equal(changed.readiness, 'RETEST_REQUIRED');
  assert.equal(changed.retest, null);
  await assert.rejects(service.call('approveDecision', { decisionId: good.id }), /Conditions changed/);
});

test('explicit confirmation and persisted write claims prevent repeated Jira work', async () => {
  const created = new Map<string, string>();
  const service = setup({
    async context() { return [{ source: 'Jira', status: 'ready', detail: 'Visible release issue', version: 'v2' }]; },
    async createTask({ label }) { const key = 'EDGE-' + (created.size + 10); created.set(label, key); return key; },
    async recoverTask({ label }) { return created.get(label); },
  });
  await service.call('importWorkspace', { workspace: live(demoWorkspace(time)) });
  const first = await service.call('verify', request) as DecisionRecord;
  await assert.rejects(service.call('createTasks', { decisionId: first.id }), /confirm/);
  assert.equal(created.size, 0);
  const payload = { decisionId: first.id, confirm: true };
  const initial = await service.call('createTasks', payload);
  const repeated = await service.call('createTasks', payload);
  assert.deepEqual(repeated, initial);
  assert.equal(created.size, first.retest!.tests.length);
});

test('unconfigured, inaccessible and independently owned workspaces stay separate', async () => {
  const left = setup();
  const right = setup();
  await left.call('loadDemo');
  await assert.rejects(right.call('verify', request), /Open the demo/);
  await assert.rejects(setup({ readOnly: true }).call('loadDemo'), /only read/);
  const dataset = live(demoWorkspace(time));
  dataset.evidence.push(...demoEvidence(dataset.releases[0], time).map(item => seal({ ...item, source: { ...item.source, kind: 'imported' } })));
  await right.call('importWorkspace', { workspace: dataset });
  const unknown = await right.call('verify', request) as DecisionRecord;
  assert.equal(unknown.readiness, 'UNKNOWN');
  assert.equal(unknown.context[0].status, 'incomplete');
});

test('change-impact compares target artifact pins and policies', async () => {
  const service = setup();
  await service.call('loadDemo');
  const result = await service.call('verify', { ...request, operation: 'ANALYZE_CHANGE_IMPACT', compareWith: 'vision-2.3' }) as DecisionRecord;
  assert.equal(result.impact?.baselineReadiness, 'READY_FOR_HUMAN_APPROVAL');
  assert.deepEqual(result.impact?.changed.find(row => row.device === 'jetson-edge')?.fields, ['model', 'runtime', 'commit', 'policies']);
});

test('a simulated upload cannot clear a live-linked release', async () => {
  const service = setup({ async context() { return [{ source: 'Jira', status: 'ready', detail: 'Visible release issue' }]; } });
  const dataset = demoWorkspace(time);
  dataset.releases[0].jiraIssue = 'EDGE-24';
  dataset.evidence.push(...demoEvidence(dataset.releases[0], time));
  await service.call('importWorkspace', { workspace: dataset });
  const result = await service.call('verify', request) as DecisionRecord;
  assert.equal(result.readiness, 'UNKNOWN');
  assert.match(result.context.at(-1)!.detail, /Remove simulated evidence/);
});

test('an ambiguous write cannot issue a second Jira POST even after the user retries', async () => {
  let calls = 0;
  const service = setup({
    async context() { return [{ source: 'Jira', status: 'ready', detail: 'Visible release issue', version: 'v2' }]; },
    async createTask() { calls++; throw new Error('Connection interrupted after starting the Jira write'); },
  });
  await service.call('importWorkspace', { workspace: live(demoWorkspace(time)) });
  const first = await service.call('verify', request) as DecisionRecord;
  const payload = { decisionId: first.id, confirm: true };
  await assert.rejects(service.call('createTasks', payload), /Connection interrupted/);
  await assert.rejects(service.call('createTasks', payload), /prior Jira attempt/);
  assert.equal(calls, 1);
});

test('connector exceptions resolve to unavailable and a fresh context check protects ready decisions', async () => {
  let fail = false;
  const service = setup({
    async context() {
      if (fail) throw new Error('connector request timed out');
      return [{ source: 'Jira', status: 'ready', detail: 'Visible release issue', version: 'v2' }];
    },
  });
  const dataset = demoWorkspace(time);
  dataset.evidence.push(...demoEvidence(dataset.releases[0], time));
  await service.call('importWorkspace', { workspace: live(dataset) });
  const good = await service.call('verify', request) as DecisionRecord;
  assert.equal(good.readiness, 'READY_FOR_HUMAN_APPROVAL');
  fail = true;
  await assert.rejects(service.call('approveDecision', { decisionId: good.id }), /Conditions changed/);
  const latest = await service.call('verify', request) as DecisionRecord;
  assert.equal(latest.readiness, 'UNKNOWN');
  assert.equal(latest.context[0].status, 'unavailable');
});

test('typed policy, missing-evidence and historical explanation operations respect scope', async () => {
  const service = setup();
  await service.call('loadDemo');
  await assert.rejects(service.call('verify', { ...request, operation: 'CHECK_POLICY' }), /policy identifier/);
  const scoped = await service.call('verify', { ...request, operation: 'CHECK_POLICY', policies: ['jetson-edge-latency'] }) as DecisionRecord;
  assert.deepEqual(scoped.findings.map(row => row.requirement), ['jetson-edge-latency']);
  const gaps = await service.call('verify', { ...request, operation: 'FIND_MISSING_EVIDENCE' }) as DecisionRecord;
  assert.deepEqual(gaps.evidenceGaps, ['arm-nvr-accuracy', 'factory-gateway-accuracy', 'factory-gateway-memory']);
  const explanation = { ...request, operation: 'EXPLAIN_DECISION', decisionId: scoped.id };
  assert.deepEqual(await service.call('verify', explanation), scoped);
  await assert.rejects(service.call('verify', { ...explanation, release: 'vision-2.3' }), /different release/);
});

test('demo correction is idempotent and uses the service clock', async () => {
  const service = setup();
  await service.call('loadDemo');
  const input = { release: 'vision-2.4' };
  await service.call('applyDemoCorrection', input);
  const original = await service.call('exportWorkspace') as Workspace;
  assert.ok(original.evidence.filter(item => item.id.startsWith('V24-R2')).every(item => item.observedAt === new Date(time).toISOString()));
  await service.call('applyDemoCorrection', input);
  assert.deepEqual(await service.call('exportWorkspace'), original);
  const result = await service.call('verify', request) as DecisionRecord;
  assert.equal(result.readiness, 'READY_FOR_HUMAN_APPROVAL');
  await service.call('importWorkspace', { workspace: original });
  await assert.rejects(service.call('applyDemoCorrection', input), /demo workspace/);
});

test('comparison cannot bypass the simulated-evidence guard on a Jira-linked baseline', async () => {
  const service = setup({ async context() { return [{ source: 'Jira', status: 'ready', detail: 'Visible release issue' }]; } });
  const dataset = demoWorkspace(time);
  dataset.releases[1].jiraIssue = 'EDGE-23';
  await service.call('importWorkspace', { workspace: dataset });
  const direct = await service.call('verify', { ...request, release: 'vision-2.3' }) as DecisionRecord;
  const comparison = await service.call('verify', { ...request, operation: 'COMPARE_RELEASES', compareWith: 'vision-2.3' }) as DecisionRecord;
  assert.equal(direct.readiness, 'UNKNOWN');
  assert.equal(comparison.impact?.baselineReadiness, direct.readiness);
});
