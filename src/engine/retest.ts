import type { Release } from '../domain';
import type { Finding } from './types';

export type TestCandidate = Release['tests'][number];
export interface Retest {
  tests: TestCandidate[];
  minutes: number;
  budget: number;
  mandatoryCovered: boolean;
  uncovered: string[];
  weightedCoverage: number;
  minimumMandatoryMinutes: number | null;
  alternative: { tests: TestCandidate[]; minutes: number; weightedCoverage: number } | null;
  optimalityGap: number | null;
}

export function retest(release: Release, findings: Finding[], budget: number): Retest {
  const pending = findings.filter(finding => finding.state !== 'pass');
  const mandatory = new Set(pending.filter(item => item.mandatory).map(item => item.requirement));
  const weights = new Map(pending.map(item => [item.requirement, item.rule.weight]));
  const tests = release.tests.filter(test => test.covers.some(item => weights.has(item)));
  const keys = [...weights.keys()];
  const bits = new Map(keys.map((key, index) => [key, 1n << BigInt(index)]));
  const requiredMask = [...mandatory].reduce((mask, key) => mask | bits.get(key)!, 0n);
  const masks = tests.map(test => test.covers.reduce((mask, key) => mask | (bits.get(key) ?? 0n), 0n));

  type Option = { selected: number[]; mask: bigint; minutes: number; weight: number };
  function option(selected: number[], minutes: number, mask: bigint): Option {
    return { selected, minutes, mask, weight: keys.reduce((total, key) => (mask & bits.get(key)!) === 0n ? total : total + weights.get(key)!, 0) };
  }
  let cheapest: Option | undefined;
  let optimum: Option | undefined;
  function visit(index: number, selected: number[], minutes: number, mask: bigint) {
    if (index < tests.length) {
      visit(index + 1, selected, minutes, mask);
      if ((masks[index] & ~mask) !== 0n)
        visit(index + 1, [...selected, index], minutes + tests[index].minutes, mask | masks[index]);
      return;
    }
    if ((mask & requiredMask) !== requiredMask) return;
    if (!cheapest || minutes < cheapest.minutes) cheapest = option(selected, minutes, mask);
    if (minutes <= budget) {
      const next = option(selected, minutes, mask);
      if (!optimum || next.weight > optimum.weight || (next.weight === optimum.weight && next.minutes < optimum.minutes)) optimum = next;
    }
  }
  visit(0, [], 0, 0n);
  let current = cheapest && cheapest.minutes <= budget ? cheapest : option([], 0, 0n);
  while (cheapest && cheapest.minutes <= budget) {
    let best: Option | undefined;
    let ratio = 0;
    tests.forEach((test, index) => {
      if (current.minutes + test.minutes > budget || (masks[index] & ~current.mask) === 0n) return;
      const next = option([...current.selected, index], current.minutes + test.minutes, current.mask | masks[index]);
      const gain = (next.weight - current.weight) / test.minutes;
      if (gain > ratio) { best = next; ratio = gain; }
    });
    if (!best) break;
    current = best;
  }
  const alternative = optimum && optimum.selected.length ? {
    tests: optimum.selected.map(index => tests[index]), minutes: optimum.minutes, weightedCoverage: optimum.weight,
  } : null;
  return {
    tests: current.selected.map(index => tests[index]), minutes: current.minutes, budget,
    mandatoryCovered: (current.mask & requiredMask) === requiredMask,
    uncovered: keys.filter(key => (current.mask & bits.get(key)!) === 0n),
    weightedCoverage: current.weight, minimumMandatoryMinutes: cheapest?.minutes ?? null,
    alternative, optimalityGap: optimum ? optimum.weight - current.weight : null,
  };
}
