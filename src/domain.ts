import { z } from 'zod';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const title = z.string().trim().min(1).max(120);
const finite = z.number().finite();
export const timestamp = z.iso.datetime();
export const issueKey = z.string().regex(/^[A-Z][A-Z0-9_]{0,24}-[1-9]\d{0,9}$/);
export const artifacts = z.strictObject({ model: hash, firmware: hash, runtime: hash, commit: z.string().regex(/^[a-f0-9]{40,64}$/) });
export const targets = z.strictObject({ id, name: title, artifacts });
export const sourceKind = z.enum(['demo', 'synthetic', 'measured', 'imported']);
const source = z.strictObject({ kind: sourceKind, identifier: title });
const unit = z.enum(['ms', 'MiB', 'ratio', 'items/s']);
const statistic = z.enum(['mean', 'p95', 'max', 'ratio']);
export const rule = z.strictObject({
  id, name: title, device: id, test: id, testVersion: id, policyVersion: id, dataset: id,
  unit, statistic, op: z.enum(['lte', 'gte']), threshold: finite, minSamples: z.int().min(1).max(1_000_000),
  maxAgeHours: finite.positive().max(87600), mandatory: z.boolean(), weight: finite.positive().max(100),
});
const observation = z.strictObject({
  unit, statistic, value: finite.nonnegative(), samples: z.int().min(1).max(1_000_000),
}).superRefine((value, ctx) => {
  if ((value.unit === 'ratio' && value.value > 1) || (value.statistic === 'ratio' && value.unit !== 'ratio'))
    ctx.addIssue({ code: 'custom', message: 'Invalid ratio observation' });
});
export const recordBody = z.strictObject({
  schemaVersion: z.literal(1), id, release: id, device: id, requirement: id, artifacts,
  test: id, testVersion: id, policyVersion: id, dataset: id, observedAt: timestamp,
  run: id, observation, source,
});
export const evidenceRecord = recordBody.extend({ integrity: hash });
export const testCandidate = z.strictObject({
  id, name: title, minutes: z.int().min(1).max(1440), covers: z.array(id).min(1).max(45),
});
export const release = z.strictObject({
  id, name: title, targets: z.array(targets).min(1).max(20), rules: z.array(rule).min(1).max(45),
  tests: z.array(testCandidate).max(16), jiraIssue: issueKey.optional(),
  graphPageId: z.string().regex(/^\d{1,24}$/).optional(),
}).superRefine((value, ctx) => {
  for (const group of [value.targets, value.rules, value.tests]) {
    if (new Set(group.map(item => item.id)).size !== group.length)
      ctx.addIssue({ code: 'custom', message: 'Identifiers must be unique within each group' });
  }
  if (value.rules.some(item => !value.targets.some(target => target.id === item.device))
      || value.tests.some(test => test.covers.some(key => !value.rules.some(item => item.id === key)))
      || !value.rules.some(item => item.mandatory)
      || value.targets.some(target => !value.rules.some(item => item.mandatory && item.device === target.id)))
    ctx.addIssue({ code: 'custom', message: 'Every target needs a mandatory policy and test coverage must reference known requirements' });
  if (value.graphPageId && !value.jiraIssue)
    ctx.addIssue({ code: 'custom', message: 'A Graph requirement needs a Jira release issue' });
});
export const workspace = z.strictObject({
  schemaVersion: z.literal(1), releases: z.array(release).min(1).max(12), evidence: z.array(evidenceRecord).max(800),
}).superRefine((value, ctx) => {
  const releases = new Map(value.releases.map(item => [item.id, item]));
  if (releases.size !== value.releases.length || new Set(value.evidence.map(item => item.id)).size !== value.evidence.length)
    ctx.addIssue({ code: 'custom', message: 'Duplicate release or evidence identifier' });
  if (value.evidence.some(item => !releases.get(item.release)?.rules.some(rule => rule.id === item.requirement && rule.device === item.device)))
    ctx.addIssue({ code: 'custom', message: 'Each evidence record must reference a known release, requirement and target' });
});
const operations = ['VERIFY_RELEASE', 'CHECK_POLICY', 'FIND_MISSING_EVIDENCE', 'ANALYZE_CHANGE_IMPACT', 'COMPARE_RELEASES', 'GENERATE_RETEST_PLAN', 'EXPLAIN_DECISION'] as const;
export const queryPlan = z.strictObject({
  operation: z.enum(operations), release: id, compareWith: id.optional(), decisionId: id.optional(), devices: z.array(id).min(1).max(20).optional(),
  policies: z.array(id).min(1).max(45).optional(), sources: z.array(sourceKind).min(1).max(4).optional(),
  budget: z.strictObject({ maxRows: z.int().min(1).max(150_000), retestMinutes: z.int().min(0).max(1440) }),
  verification: z.enum(['independent', 'optimized']).default('independent'),
}).superRefine((value, ctx) => {
  const needsBase = ['COMPARE_RELEASES', 'ANALYZE_CHANGE_IMPACT'].includes(value.operation);
  if (value.operation === 'CHECK_POLICY' && !value.policies?.length)
    ctx.addIssue({ code: 'custom', message: 'Policy checks require at least one policy identifier' });
  if ((value.operation === 'EXPLAIN_DECISION') !== Boolean(value.decisionId))
    ctx.addIssue({ code: 'custom', message: 'Only decision explanation accepts an audit identifier, which it requires' });
  if (value.operation === 'EXPLAIN_DECISION' && (value.devices || value.policies || value.sources))
    ctx.addIssue({ code: 'custom', message: 'A historical decision must keep its original scope' });
  if (needsBase !== Boolean(value.compareWith) || value.compareWith === value.release)
    ctx.addIssue({ code: 'custom', message: 'Comparison requires a different baseline release' });
});
export type Evidence = z.infer<typeof evidenceRecord>;
export type Release = z.infer<typeof release>;
export type Workspace = z.infer<typeof workspace>;
export type Rule = z.infer<typeof rule>;
export type Query = z.infer<typeof queryPlan>;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).filter(key => record[key] !== undefined).sort()
      .map(key => JSON.stringify(key) + ':' + canonical(record[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function digest(value: unknown): string {
  return bytesToHex(sha256(new TextEncoder().encode(canonical(value))));
}

export function seal(record: Omit<Evidence, 'integrity'>): Evidence {
  const { integrity: _old, ...body } = record as Evidence;
  return { ...body, integrity: digest(body) };
}

export function intact({ integrity, ...body }: Evidence): boolean {
  return integrity === digest(body);
}
