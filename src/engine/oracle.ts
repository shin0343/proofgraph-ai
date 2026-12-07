import { intact, type Evidence, type Query, type Release, type Rule } from '../domain';
import type { Finding, Rejection } from './types';

export function reference(release: Release, rules: Rule[], evidence: readonly Evidence[], now: number, sources?: Query['sources']): Finding[] {
  return rules.map(rule => {
    const target = release.targets.find(item => item.id === rule.device)!;
    const candidates = evidence.filter(item =>
      item.release === release.id && item.requirement === rule.id && item.device === rule.device
      && (!sources || sources.includes(item.source.kind))
    ).sort((a, b) => a.id.localeCompare(b.id));
    const latest = new Map<number, { time: number; ids: string[] }>();
    const seen: Evidence[] = [];
    const rejected: Finding['rejected'] = [];
    let conflict = false;
    for (const item of candidates) {
      const time = new Date(item.observedAt).getTime();
      let reason: Rejection | undefined;
      if (!intact(item)) reason = 'integrity';
      else if (item.artifacts.model !== target.artifacts.model || item.artifacts.firmware !== target.artifacts.firmware
        || item.artifacts.runtime !== target.artifacts.runtime || item.artifacts.commit !== target.artifacts.commit) reason = 'artifact';
      else if (item.test !== rule.test || item.testVersion !== rule.testVersion || item.policyVersion !== rule.policyVersion
        || item.dataset !== rule.dataset) reason = 'version';
      else if (!(time <= now && time >= now - 3600000 * rule.maxAgeHours)) reason = 'freshness';
      else if (item.observation.unit !== rule.unit || item.observation.statistic !== rule.statistic
        || item.observation.samples < rule.minSamples) reason = 'measurement';
      if (reason) {
        rejected.push({ id: item.id, reason });
        continue;
      }
      const sameRun = seen.find(row => row.run === item.run);
      if (sameRun) {
        if (sameRun.observation.value !== item.observation.value || sameRun.observation.samples !== item.observation.samples
            || Date.parse(sameRun.observedAt) !== time) conflict = true;
        else {
          rejected.push({ id: item.id, reason: 'duplicate' });
          continue;
        }
      }
      seen.push(item);
      const v = item.observation.value;
      const entry = latest.get(v);
      if (!entry || entry.time < time) latest.set(v, { time, ids: [item.id] });
      else if (entry.time === time) entry.ids.push(item.id);
    }
    const newest = Math.max(-Infinity, ...Array.from(latest.values(), item => item.time));
    const values = [...latest.entries()].filter(([, item]) => item.time === newest);
    const value = values.length === 1 && !conflict ? values[0][0] : undefined;
    let state: Finding['state'] = 'missing';
    if (conflict || values.length > 1) state = 'conflict';
    else if (value !== undefined)
      state = (rule.op === 'gte' ? value >= rule.threshold : value <= rule.threshold) ? 'pass' : 'violation';
    return {
      requirement: rule.id, device: rule.device, name: rule.name, state, mandatory: rule.mandatory, rule, value,
      evidence: (conflict ? seen.map(item => item.id) : values.flatMap(([, item]) => item.ids)).sort(),
      rejected,
    };
  });
}
