import { intact, type Evidence, type Query, type Release, type Rule } from '../domain';
import { reference } from './oracle';
import type { Finding, GetCandidates, Readiness, Rejection, ReleaseContext } from './types';

export type Strategy = 'full-scan' | 'release-index' | 'requirement-index';
export interface Candidate {
  strategy: Strategy;
  rows: number;
  estimatedMs: number;
  lookups: number;
}
export interface Explain {
  logical: string[];
  candidates: Candidate[];
  selected: Strategy;
  initial: Strategy;
  adapted: boolean;
  scanned: number;
  validationRows: number;
  oracleRows: number;
  oracleValidationRows: number;
  elapsedMs: number;
  apiRequests: null;
  cacheHits: 0;
}

function group(index: Map<string, Evidence[]>, key: string, evidence: Evidence) {
  const rows = index.get(key);
  if (rows) rows.push(evidence);
  else index.set(key, [evidence]);
}

export class EvidenceIndex {
  readonly byRelease = new Map<string, Evidence[]>();
  readonly byRequirement = new Map<string, Evidence[]>();
  constructor(readonly rows: readonly Evidence[]) {
    for (const row of rows) {
      group(this.byRelease, row.release, row);
      group(this.byRequirement, this.key(row.release, row.requirement, row.device), row);
    }
  }
  key(release: string, requirement: string, device: string) {
    return JSON.stringify([release, requirement, device]);
  }
  forRule(release: string, rule: Rule): readonly Evidence[] {
    return this.byRequirement.get(this.key(release, rule.id, rule.device)) ?? [];
  }
}

export function estimate(index: EvidenceIndex, release: Release, rules: Rule[], hint?: { releaseRows: number; ruleRows: number }): Candidate[] {
  const releaseRows = hint?.releaseRows ?? index.byRelease.get(release.id)?.length ?? 0;
  const ruleRows = hint?.ruleRows ?? rules.reduce((count, rule) => count + index.forRule(release.id, rule).length, 0);
  // Local millisecond estimates rounded from artifacts/optimizer/calibration.json.
  const scanRowMs = 0.000006;
  const bucketLookupMs = 0.00014;
  const candidateValidationMs = 0.055;
  const validation = ruleRows * candidateValidationMs;
  return [
    { strategy: 'full-scan', rows: index.rows.length, lookups: 0, estimatedMs: index.rows.length * scanRowMs + validation },
    { strategy: 'release-index', rows: releaseRows, lookups: 1, estimatedMs: bucketLookupMs + releaseRows * scanRowMs + validation },
    { strategy: 'requirement-index', rows: ruleRows, lookups: rules.length, estimatedMs: rules.length * bucketLookupMs + ruleRows * scanRowMs + validation },
  ].sort((a, b) => a.estimatedMs - b.estimatedMs) as Candidate[];
}

function candidatesFor(index: EvidenceIndex, release: Release, strategy: Strategy, rules: Rule[], sources?: Query['sources']): GetCandidates {
  const allowedSource = (row: Evidence) => !sources || sources.includes(row.source.kind);
  if (strategy === 'requirement-index') return rule => index.forRule(release.id, rule).filter(allowedSource);
  const devices = new Map(rules.map(rule => [rule.id, rule.device]));
  const grouped = new Map<string, Evidence[]>();
  for (const row of strategy === 'full-scan' ? index.rows : index.byRelease.get(release.id) ?? []) {
    if (row.release === release.id && devices.get(row.requirement) === row.device && allowedSource(row)) {
      group(grouped, row.requirement, row);
    }
  }
  return rule => grouped.get(rule.id) ?? [];
}

export function evaluate(release: Release, rules: Rule[], get: GetCandidates, now: number): Finding[] {
  const targets = new Map(release.targets.map(target => [target.id, target]));
  return rules.map(rule => {
    const expected = targets.get(rule.device)!.artifacts;
    const runs = new Map<string, Evidence>();
    const accepted: string[] = [];
    const rejected: Finding['rejected'] = [];
    let newest = -Infinity;
    let selected: Evidence[] = [];
    let conflict = false;
    const oldest = now - rule.maxAgeHours * 3_600_000;
    for (const item of [...get(rule)].sort((a, b) => a.id.localeCompare(b.id))) {
      const time = Date.parse(item.observedAt);
      let reason: Rejection | undefined;
      if (!intact(item)) reason = 'integrity';
      else if (Object.keys(expected).some(field => item.artifacts[field as keyof typeof expected] !== expected[field as keyof typeof expected]))
        reason = 'artifact';
      else if (item.policyVersion !== rule.policyVersion || item.dataset !== rule.dataset
        || item.test !== rule.test || item.testVersion !== rule.testVersion) reason = 'version';
      else if (time < oldest || time > now) reason = 'freshness';
      else if (item.observation.unit !== rule.unit || item.observation.statistic !== rule.statistic
        || item.observation.samples < rule.minSamples) reason = 'measurement';
      else {
        const previous = runs.get(item.run);
        if (previous) {
          if (previous.observation.value === item.observation.value && previous.observation.samples === item.observation.samples
            && Date.parse(previous.observedAt) === time) reason = 'duplicate';
          else conflict = true;
        } else runs.set(item.run, item);
      }
      if (reason) {
        rejected.push({ id: item.id, reason });
        continue;
      }
      accepted.push(item.id);
      if (time > newest) {
        newest = time;
        selected = [item];
      } else if (time === newest) selected.push(item);
    }
    const values = new Set(selected.map(item => item.observation.value));
    const value = !conflict && values.size === 1 ? selected[0].observation.value : undefined;
    let state: Finding['state'] = 'missing';
    if (conflict || values.size > 1) state = 'conflict';
    else if (value !== undefined)
      state = (rule.op === 'lte' ? value <= rule.threshold : value >= rule.threshold) ? 'pass' : 'violation';
    return {
      requirement: rule.id, device: rule.device, name: rule.name, state, mandatory: rule.mandatory,
      rule, value, evidence: (conflict ? accepted : selected.map(item => item.id)).sort(), rejected,
    };
  });
}

export function execute(index: EvidenceIndex, release: Release, query: Query, now: number, options?: {
  force?: Strategy;
  hint?: { releaseRows: number; ruleRows: number };
  disableAdaptive?: boolean;
  context?: ReleaseContext[];
}) {
  const start = performance.now();
  const rules = release.rules.filter(rule => (!query.devices || query.devices.includes(rule.device))
    && (!query.policies || query.policies.includes(rule.id)));
  const initial = estimate(index, release, rules, options?.hint)[0].strategy;
  const candidates = estimate(index, release, rules);
  const chosen = candidates.find(candidate => candidate.strategy === (options?.force ?? (
    options?.disableAdaptive ? initial : candidates[0].strategy
  )))!;
  const oracleRows = query.verification === 'independent' ? index.rows.length * rules.length : 0;
  const validationRows = candidates.find(item => item.strategy === 'requirement-index')!.rows;
  const budgeted = chosen.rows + validationRows * (oracleRows ? 2 : 1) + oracleRows <= query.budget.maxRows;
  const explain: Explain = {
    logical: ['Select release and target scope', 'Resolve mandatory policies', 'Retrieve candidate evidence',
      'Check integrity, versions, provenance and freshness', 'Reconcile run identities', 'Evaluate thresholds',
      ...(oracleRows ? ['Reconcile independent reference scan'] : []), 'Produce decision'],
    candidates, selected: chosen.strategy, initial, adapted: !options?.force && chosen.strategy !== initial,
    scanned: 0, validationRows: 0, oracleRows: 0, oracleValidationRows: 0,
    elapsedMs: 0, apiRequests: null, cacheHits: 0,
  };
  let findings: Finding[] = [];
  let verification: 'agreed' | 'optimized' | 'unavailable' | 'mismatch' = 'unavailable';
  if (budgeted && rules.length) {
    const get = candidatesFor(index, release, chosen.strategy, rules, query.sources);
    findings = evaluate(release, rules, rule => {
      const rows = get(rule);
      explain.validationRows += rows.length;
      return rows;
    }, now);
    explain.scanned = chosen.rows;
    verification = 'optimized';
    if (query.verification === 'independent') {
      const expected = reference(release, rules, index.rows, now, query.sources);
      explain.oracleRows = oracleRows;
      explain.oracleValidationRows = explain.validationRows;
      verification = JSON.stringify(expected) === JSON.stringify(findings) ? 'agreed' : 'mismatch';
    }
  }
  const required = findings.filter(item => item.mandatory);
  let readiness: Readiness = 'UNKNOWN';
  if (verification !== 'unavailable' && verification !== 'mismatch') {
    if (required.some(item => item.state === 'violation')) readiness = 'BLOCKED';
    else if (required.some(item => item.state === 'conflict')) readiness = 'UNKNOWN';
    else if ((options?.context ?? []).some(item => item.status === 'mismatch')) readiness = 'RETEST_REQUIRED';
    else if ((options?.context ?? []).some(item => item.status !== 'ready')) readiness = 'UNKNOWN';
    else if (required.some(item => item.state === 'missing')) readiness = 'RETEST_REQUIRED';
    else if (verification === 'agreed' && rules.length === release.rules.length && !query.sources)
      readiness = 'READY_FOR_HUMAN_APPROVAL';
  }
  explain.elapsedMs = performance.now() - start;
  return { readiness, findings, plan: explain, verification, budgeted };
}
