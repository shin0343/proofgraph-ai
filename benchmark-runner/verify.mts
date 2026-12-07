import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { intact, workspace, type Evidence } from '../src/domain.ts';
import { createService, type DecisionRecord, type State } from '../src/application/service.ts';

const directory = process.argv[2] ?? 'artifacts/inference';
const json = (file: string) => JSON.parse(readFileSync(join(directory, file), 'utf8'));
const summary = json('summary.json');
const rows = readFileSync(join(directory, 'samples.csv'), 'utf8').trim().split(/\r?\n/).slice(1).map(row => row.split(','));
assert.equal(rows.length, summary.samplesPerRepetition * summary.repetitions * 3);
assert.equal(new Set(rows.map(row => row.slice(0, 3).join(','))).size, rows.length);
const baseline = new Map(rows.filter(row => row[0] === 'baseline').map(([, , , frame, , score]) => [frame, Number(score)]));
for (const variant of ['baseline', 'regression', 'corrected']) {
  const reported = summary.summary[variant];
  const observations = rows.filter(row => row[0] === variant);
  assert.equal(observations.length, reported.samples);
  const times = observations.map(row => Number(row[4])).sort((a, b) => a - b);
  for (const quantile of [50, 95, 99]) {
    const index = Math.ceil(times.length * quantile / 100) - 1;
    assert.equal(times[index] / 1_000_000, reported[`p${quantile}_ms`]);
  }
  const p95ByRepetition = Array.from({ length: summary.repetitions }, (_, i) => {
    const samples = observations.filter(row => Number(row[1]) === i + 1).map(row => Number(row[4])).sort((a, b) => a - b);
    return samples[Math.ceil(samples.length * 0.95) - 1] / 1_000_000;
  });
  assert.deepEqual(p95ByRepetition, reported.p95_by_repetition_ms);
  assert.equal(Math.max(...observations.map(row => Math.abs(Number(row[5]) - baseline.get(row[3])!))), reported.max_score_drift);
  const model = readFileSync(join(directory, `${variant}.onnx`));
  assert.equal(createHash('sha256').update(model).digest('hex'), reported.model_sha256);
  assert.equal(model.length, reported.model_bytes);
}

const before = workspace.parse(json('workspace-before-retest.json'));
const complete = workspace.parse(json('workspace-stale-carry-forward.json'));
const addition = json('corrected-evidence.json') as { evidence: Evidence[] };
assert(complete.evidence.every(intact));
let state: State | undefined;
const service = createService({
  load: async () => state,
  save: async next => { state = next; },
  clear: async () => { state = undefined; },
  context: async () => [],
  claim: async () => { throw new Error('Unexpected external write'); },
  createTask: async () => { throw new Error('Unexpected external write'); },
  now: () => Date.parse(summary.observedAt) + 1,
});
const verify = async (release: string) => service.call('verify', {
  release, operation: 'VERIFY_RELEASE', budget: { maxRows: 1000, retestMinutes: 2 },
}) as Promise<DecisionRecord>;
await service.call('importWorkspace', { workspace: before });
const initial = await verify('patch-cnn-baseline');
assert.equal(initial.readiness, 'READY_FOR_HUMAN_APPROVAL');
assert.equal(initial.verification, 'agreed');

const regression = await verify('patch-cnn-regression');
assert.equal(regression.readiness, 'BLOCKED');
assert.equal(regression.verification, 'agreed');
assert.equal(regression.findings[0].value, summary.summary.regression.p95_ms);
assert.deepEqual(regression.findings[0].rejected, [{ id: 'legacy-candidate-tail-latency', reason: 'artifact' }]);

const missing = await verify('patch-cnn-corrected');
assert.equal(missing.readiness, 'RETEST_REQUIRED');
assert.equal(missing.retest?.tests[0]?.id, 'profile-patch-cpu');
assert.equal(missing.retest?.mandatoryCovered, true);

await service.call('importEvidence', addition);
const exported = workspace.parse(await service.call('exportWorkspace'));
assert.deepEqual(exported.releases, complete.releases);
const byId = (a: Evidence, b: Evidence) => a.id.localeCompare(b.id);
assert.deepEqual([...exported.evidence].sort(byId), [...complete.evidence].sort(byId));
const recovered = await verify('patch-cnn-corrected');
assert.equal(recovered.readiness, 'READY_FOR_HUMAN_APPROVAL');
assert.equal(recovered.verification, 'agreed');
assert.equal(recovered.findings[0].value, summary.summary.corrected.p95_ms);
console.log(`Verified ${rows.length} timed calls, 3 model hashes, and measured import, regression, and correction through the shared application service.`);
