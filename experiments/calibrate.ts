import { demoWorkspace } from '../src/application/demo';
import { intact } from '../src/domain';
import { EvidenceIndex } from '../src/engine';

const workspace = demoWorkspace();
const release = workspace.releases[0];
const rule = release.rules[0];
const examples = Array.from({ length: 60_000 }, (_, i) => ({ ...workspace.evidence[0], release: 'external-' + (i % 37) }));
const index = new EvidenceIndex(examples);
let checksum = 0;
function measure(operation: () => number, iterations: number, units: number) {
  for (let i = 0; i < 12; i++) checksum += operation();
  const samples = Array.from({ length: 15 }, () => {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) checksum += operation();
    return (performance.now() - start) / (iterations * units);
  }).sort((a, b) => a - b);
  return { median: samples[7], p95: samples[14], samples };
}
const scan = measure(() => {
  let count = 0;
  for (const item of examples) if (item.release === release.id && item.requirement === rule.id) count++;
  return count;
}, 30, examples.length);
const lookup = measure(() => index.forRule('external-' + (checksum % 37), rule).length, 6000, 1);
const integrity = measure(() => workspace.evidence.reduce((n, item) => n + Number(intact(item)), 0), 30, workspace.evidence.length);
console.log(JSON.stringify({ unit: 'milliseconds', scan, lookup, integrity, checksum }, null, 2));
