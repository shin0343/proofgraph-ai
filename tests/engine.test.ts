import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoEvidence, demoWorkspace } from '../src/application/demo';
import { digest, queryPlan, seal, workspace, type Evidence, type Query } from '../src/domain';
import { EvidenceIndex, execute, type Strategy } from '../src/engine';
import { retest } from '../src/engine/retest';

const now = Date.parse('2026-12-01T18:00:00Z');
const demo = demoWorkspace(now);
const release = demo.releases[0];
const query: Query = { operation: 'VERIFY_RELEASE', release: release.id, budget: { maxRows: 150_000, retestMinutes: 45 }, verification: 'independent' };
const all = [...demo.evidence, ...demoEvidence(release, now)];
const strategies: Strategy[] = ['full-scan', 'release-index', 'requirement-index'];
const check = (rows: Evidence[], argument = query) => execute(new EvidenceIndex(rows), release, argument, now);

test('regression case exposes version mismatch, missing evidence and target p95 violation', () => {
  const result = check(demo.evidence);
  assert.equal(workspace.safeParse(demo).success, true);
  assert.equal(result.readiness, 'BLOCKED');
  assert.equal(result.verification, 'agreed');
  const entries = new Map(result.findings.map(row => [row.requirement, row]));
  assert.equal(entries.get('arm-nvr-accuracy')!.rejected[0].reason, 'artifact');
  assert.equal(entries.get('factory-gateway-accuracy')!.rejected[0].reason, 'version');
  assert.equal(entries.get('jetson-edge-latency')!.value, 56.8);
  assert.equal(entries.get('factory-gateway-memory')!.state, 'missing');
  assert.equal(check(all).readiness, 'READY_FOR_HUMAN_APPROVAL');
});

test('valid time, units, sample counts, and four artifact pins are enforced across all physical plans', () => {
  const record = all.find(row => row.id === 'V24-R2-arm-nvr-accuracy')!;
  const mutations: Array<[Partial<Evidence>, string]> = [
    [{ artifacts: { ...record.artifacts, model: digest('foreign-model') } }, 'artifact'],
    [{ artifacts: { ...record.artifacts, firmware: digest('foreign-firmware') } }, 'artifact'],
    [{ artifacts: { ...record.artifacts, runtime: digest('foreign-runtime') } }, 'artifact'],
    [{ artifacts: { ...record.artifacts, commit: digest('different-commit').slice(0, 40) } }, 'artifact'],
    [{ dataset: 'old-dataset' }, 'version'], [{ testVersion: 'v2' }, 'version'], [{ test: 'different' }, 'version'],
    [{ observedAt: new Date(now - 169 * 3_600_000).toISOString() }, 'freshness'],
    [{ observedAt: new Date(now + 1).toISOString() }, 'freshness'],
    [{ observation: { ...record.observation, samples: 99 } }, 'measurement'],
    [{ observation: { ...record.observation, unit: 'ms' } }, 'measurement'],
    [{ observation: { ...record.observation, statistic: 'mean' } }, 'measurement'],
    [{}, 'integrity'],
  ];
  for (const [changes, reason] of mutations) {
    const { integrity, ...body } = record;
    const changed = reason === 'integrity' ? { ...record, integrity: digest('changed') } : seal({ ...body, ...changes });
    const index = new EvidenceIndex(all.map(row => row.id === record.id ? changed : row));
    for (const force of strategies) {
      const result = execute(index, release, query, now, { force });
      assert.equal(result.verification, 'agreed', reason + ' / ' + force);
      assert.equal(result.readiness, 'RETEST_REQUIRED');
      assert.ok(result.findings.find(row => row.requirement === record.requirement)!.rejected.some(row => row.reason === reason));
    }
  }
});

test('duplicate equivalent observations are counted once and contradictory run identities fail closed', () => {
  const record = all.find(row => row.id === 'V24-R2-jetson-edge-latency')!;
  const duplicate = seal({ ...record, id: 'copy-x' });
  const conflict = seal({ ...record, id: 'copy-y', observation: { ...record.observation, value: 10 } });
  const valid = check([...all, duplicate]);
  assert.equal(valid.readiness, 'READY_FOR_HUMAN_APPROVAL');
  assert.equal(valid.findings.find(row => row.requirement === record.requirement)!.evidence.length, 1);
  const invalid = check([...all, conflict]);
  assert.equal(invalid.verification, 'agreed');
  assert.equal(invalid.readiness, 'UNKNOWN');
  assert.equal(invalid.findings.find(row => row.requirement === record.requirement)!.state, 'conflict');
});

test('budget exhaustion, subset scope, context denial and optimized-only decisions cannot clear a release', () => {
  for (const request of [
    { ...query, budget: { ...query.budget, maxRows: 1 } },
    { ...query, devices: ['arm-nvr'] },
    { ...query, sources: ['demo'] as Query['sources'] },
    { ...query, verification: 'optimized' as const },
  ]) assert.equal(check(all, request).readiness, 'UNKNOWN');
  for (const [status, readiness] of [['access_denied', 'UNKNOWN'], ['incomplete', 'UNKNOWN'], ['unavailable', 'UNKNOWN'], ['mismatch', 'RETEST_REQUIRED']] as const) {
    const result = execute(new EvidenceIndex(all), release, query, now, { context: [{ status, source: 'Teamwork Graph', detail: 'test' }] });
    assert.equal(result.readiness, readiness);
  }
  assert.equal(queryPlan.safeParse({ ...query, rawSql: 'forbidden' }).success, false);
  assert.equal(queryPlan.safeParse({ ...query, budget: { maxRows: 150_001, retestMinutes: 10 } }).success, false);
  assert.equal(queryPlan.safeParse({ ...query, operation: 'COMPARE_RELEASES' }).success, false);
});

test('retest plan exactly enforces minimum mandatory cost before optional coverage', () => {
  const plan = retest(release, check(demo.evidence).findings, 45);
  assert.equal(plan.minutes, 43);
  assert.equal(plan.minimumMandatoryMinutes, 34);
  assert.equal(plan.mandatoryCovered, true);
  assert.equal(plan.optimalityGap, 0);
  const insufficient = retest(release, check(demo.evidence).findings, 33);
  assert.equal(insufficient.mandatoryCovered, false);
  assert.deepEqual(insufficient.tests, []);
  assert.equal(insufficient.minimumMandatoryMinutes, 34);
});
