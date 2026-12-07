import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, hostname, platform, release as kernel } from 'node:os';
import { demoEvidence, demoWorkspace } from '../src/application/demo';
import { digest, seal, type Evidence, type Query, type Release } from '../src/domain';
import { EvidenceIndex, execute, type Strategy } from '../src/engine';
import { reference } from '../src/engine/oracle';
import { retest } from '../src/engine/retest';
import type { Finding, Readiness, ReleaseContext } from '../src/engine/types';

const time = Date.parse('2026-12-01T20:00:00Z');
const dataset = demoWorkspace(time);
const release = dataset.releases[0];
const query: Query = {
  operation: 'VERIFY_RELEASE', release: release.id, verification: 'independent',
  budget: { maxRows: 150_000, retestMinutes: 45 },
};
const ready = [...dataset.evidence, ...demoEvidence(release, time)];
const directory = process.argv[2] ?? 'artifacts/optimizer';
mkdirSync(directory, { recursive: true });

function random(seed: number) {
  let state = seed;
  return () => ((state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32);
}

function correctness(seed: number) {
  const rng = random(seed);
  const originals = ready.filter(row => row.release === release.id && row.id.startsWith('V24-R1-'));
  const corrected = ready.filter(row => row.id.startsWith('V24-R2-'));
  const swappable = originals.filter(row => !corrected.some(item => item.requirement === row.requirement) && release.rules.find(rule => rule.id === row.requirement)?.mandatory);
  const row = swappable[Math.floor(rng() * swappable.length)];
  const rows = ready.filter(item => item.id !== row.id);
  const mutation = seed % 12;
  const resolved: Readiness[] = [
    'READY_FOR_HUMAN_APPROVAL', 'RETEST_REQUIRED', 'RETEST_REQUIRED', 'RETEST_REQUIRED',
    'RETEST_REQUIRED', 'RETEST_REQUIRED', 'RETEST_REQUIRED', 'RETEST_REQUIRED',
    'BLOCKED', 'UNKNOWN', 'READY_FOR_HUMAN_APPROVAL', 'UNKNOWN',
  ];
  if (mutation !== 1) {
    let update = row;
    switch (mutation) {
      case 2: update = seal({ ...row, artifacts: { ...row.artifacts, firmware: digest(seed) } }); break;
      case 3: update = seal({ ...row, policyVersion: 'old' }); break;
      case 4: update = seal({ ...row, observedAt: new Date(time - 168 * 3_600_000 - 1).toISOString() }); break;
      case 5: update = seal({ ...row, observation: { ...row.observation, unit: 'items/s' } }); break;
      case 6: update = seal({ ...row, observation: { ...row.observation, samples: 1 } }); break;
      case 7: update = { ...row, integrity: digest(seed) }; break;
      case 8: update = seal({ ...row, observation: { ...row.observation, value: row.observation.unit === 'ratio' ? 0.5 : 90 } }); break;
      case 9: rows.push(seal({ ...row, id: 'conflict-' + seed, observation: { ...row.observation, samples: 101 } })); break;
      case 10: rows.push(seal({ ...row, id: 'duplicate-' + seed })); break;
    }
    rows.push(update);
  }
  for (let i = 0; i < 15; i++) {
    const alternate = ready[Math.floor(rng() * ready.length)];
    rows.push({ ...alternate, id: 'noise-' + i, release: 'unrelated-' + Math.floor(rng() * 10) });
  }
  const expected = resolved[mutation];
  const context: ReleaseContext[] = mutation === 11 ? [{ source: 'Jira', status: 'access_denied', detail: 'Injected permission failure' }] : [];
  const index = new EvidenceIndex(rows);
  const adaptive = execute(index, release, query, time, { context });
  for (const force of ['full-scan', 'release-index', 'requirement-index'] as Strategy[]) {
    const next = execute(index, release, query, time, { context, force });
    assert.deepEqual(next.findings, adaptive.findings);
  }
  return {
    seed, mutation, split: seed >= 20_000 ? 'holdout' : 'development', expected, actual: adaptive.readiness,
    agreed: adaptive.verification === 'agreed',
  };
}

const correctnessRows = [...Array.from({ length: 1200 }, (_, i) => i + 1), ...Array.from({ length: 144 }, (_, i) => i + 20_001)]
  .map(correctness);
assert.ok(correctnessRows.every(row => row.expected === row.actual && row.agreed));

type Label = 'single-pass scan' | 'release index' | 'static requirement index' | 'frozen optimizer' | 'adaptive optimizer' | 'standalone oracle';
const methods: [Label, Strategy | undefined][] = [['single-pass scan', 'full-scan'], ['release index', 'release-index'],
  ['static requirement index', 'requirement-index'], ['frozen optimizer', undefined], ['adaptive optimizer', undefined], ['standalone oracle', undefined]];
const timings: { size: number; distribution: string; method: Label; repetition: number; ms: number; scanned: number; oracleRows: number; selected: string; adapted: boolean }[] = [];
const indexBuilds: Record<string, unknown>[] = [];
for (const size of [100, 1000, 10_000, 100_000]) {
  for (const distribution of ['sparse', 'dense-slice', 'sparse-wide']) {
    const rows = [...ready];
    const noise = ready[0];
    const dense = distribution === 'dense-slice';
    const targetPolicy = release.rules.find(rule => rule.id === 'jetson-edge-latency')!;
    for (let i = rows.length; i < size; i++)
      rows.push({ ...noise, id: 'noise-' + i, release: dense ? release.id : 'other-' + (i % 91) });
    const memoryBefore = process.memoryUsage().heapUsed;
    const indexStart = performance.now();
    const index = new EvidenceIndex(rows);
    indexBuilds.push({ size, distribution, ms: performance.now() - indexStart, heapDeltaBytes: process.memoryUsage().heapUsed - memoryBefore,
      dataset: digest(rows.map(row => [row.release, row.id, row.integrity])) });
    const selectedQuery = { ...query, policies: distribution === 'sparse-wide' ? undefined : [targetPolicy.id],
      budget: { ...query.budget, maxRows: Math.max(query.budget.maxRows, size * 14) } };
    const scoped = release.rules.filter(rule => !selectedQuery.policies || selectedQuery.policies.includes(rule.id));
    const expected = reference(release, scoped, rows, time);
    const hint = { releaseRows: size, ruleRows: size };
    for (let repetition = -5; repetition < 25; repetition++) {
      for (let offset = 0; offset < methods.length; offset++) {
        const [method, force] = methods[(offset + repetition + methods.length) % methods.length];
        const start = performance.now();
        if (method === 'standalone oracle') {
          const findings = reference(release, scoped, rows, time);
          const ms = performance.now() - start;
          assert.deepEqual(findings, expected);
          if (repetition >= 0) timings.push({ size, distribution, method, repetition, ms, scanned: 0, oracleRows: rows.length * scoped.length, selected: 'reference', adapted: false });
        } else {
          const result = execute(index, release, selectedQuery, time, { force, hint, disableAdaptive: method === 'frozen optimizer' });
          const ms = performance.now() - start;
          assert.equal(result.verification, 'agreed');
          assert.deepEqual(result.findings, expected);
          if (repetition >= 0) timings.push({ size, distribution, method, repetition, ms, scanned: result.plan.scanned, oracleRows: result.plan.oracleRows, selected: result.plan.selected, adapted: result.plan.adapted });
        }
      }
    }
  }
}

function retestCase(seed: number) {
  const rng = random(seed);
  const active: Release = { ...release, tests: Array.from({ length: 9 }, (_, i) => ({
    id: 'test-' + i, name: 'Test ' + i, minutes: 4 + Math.floor(rng() * 14),
    covers: release.rules.filter((rule, j) => i === j || rng() < 0.20).map(rule => rule.id),
  })) };
  const findings: Finding[] = active.rules.map(rule => ({
    requirement: rule.id, name: rule.name, device: rule.device, state: 'missing', rule, mandatory: rule.mandatory,
    evidence: [], rejected: [],
  }));
  const budget = 25 + Math.floor(rng() * 15);
  const plan = retest(active, findings, budget);
  const observed = (tests: Release['tests']) => {
    const ids = new Set(tests.flatMap(test => test.covers));
    return {
      minutes: tests.reduce((count, test) => count + test.minutes, 0),
      weight: findings.filter(item => ids.has(item.requirement)).reduce((count, item) => count + item.rule.weight, 0),
      mandatoryCovered: findings.every(item => !item.mandatory || ids.has(item.requirement)),
    };
  };
  const fit = (ordered: Release['tests']) => {
    let remaining = budget;
    return ordered.filter(test => {
      if (test.minutes > remaining) return false;
      remaining -= test.minutes;
      return true;
    });
  };
  const randomOrder = active.tests.map(test => ({ test, draw: rng() })).sort((a, b) => a.draw - b.draw).map(item => item.test);
  const risk = (test: Release['tests'][number]) => active.rules.filter(rule => test.covers.includes(rule.id)).reduce((sum, item) => sum + item.weight, 0);
  return {
    seed, budget, minimumMandatoryMinutes: plan.minimumMandatoryMinutes, gap: plan.optimalityGap,
    results: {
      full: observed(active.tests), random: observed(fit(randomOrder)),
      risk: observed(fit([...active.tests].sort((a, b) => risk(b) - risk(a)))),
      cost: observed(fit([...active.tests].sort((a, b) => a.minutes - b.minutes))),
      marginal: observed(plan.tests), exact: observed(plan.alternative?.tests ?? []),
    },
  };
}
const retests = Array.from({ length: 120 }, (_, i) => retestCase(i + 40_001));
assert.ok(retests.every(row => row.results.marginal.mandatoryCovered === (row.minimumMandatoryMinutes !== null && row.minimumMandatoryMinutes <= row.budget)));

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(p * sorted.length) - 1];
}

const summary = indexBuilds.flatMap(({ size, distribution }) => methods.map(([method]) => {
  const group = timings.filter(row => row.size === size && row.distribution === distribution && row.method === method);
  const values = group.map(row => row.ms);
  return { size, distribution, method, p50Ms: percentile(values, .5), p95Ms: percentile(values, .95), p99Ms: percentile(values, .99),
    medianRows: percentile(group.map(row => row.scanned), .5), oracleRows: group[0].oracleRows, plans: [...new Set(group.map(row => row.selected))] };
}));
let commit: string | null = null;
try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* local run before first commit */ }
const environment = { commit, at: new Date().toISOString(), node: process.version, platform: platform(), architecture: arch(),
  cpu: cpus()[0].model, cores: cpus().length, kernel: kernel() };
const report = { environment, indexBuilds, correctness: {
  development: correctnessRows.filter(row => row.split === 'development').length,
  holdout: correctnessRows.filter(row => row.split === 'holdout').length,
  agreement: correctnessRows.filter(row => row.agreed).length,
  unsafeReady: correctnessRows.filter(row => row.actual === 'READY_FOR_HUMAN_APPROVAL' && row.expected !== row.actual).length,
  falseNonready: correctnessRows.filter(row => row.expected === 'READY_FOR_HUMAN_APPROVAL' && row.expected !== row.actual).length,
  dataset: digest(correctnessRows),
}, summary, retests };
writeFileSync(directory + '/summary.json', JSON.stringify(report, null, 2) + '\n');
writeFileSync(directory + '/correctness.json', JSON.stringify(correctnessRows, null, 2) + '\n');
writeFileSync(directory + '/latency.csv', Object.keys(timings[0]).join(',') + '\n' + timings.map(row => Object.values(row).join(',')).join('\n') + '\n');
console.log(JSON.stringify({ environment, correctness: report.correctness, comparisons: summary.length, retests: retests.length }, null, 2));
