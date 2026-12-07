import { digest, seal, type Evidence, type Release, type Rule, type Workspace } from '../domain';

function makeRelease(version: '2.3' | '2.4'): Release {
  const targets = [
    { id: 'arm-nvr', name: 'ARM NVR', runtime: 'cpu' },
    { id: 'jetson-edge', name: 'Jetson Edge', runtime: 'tensorrt' },
    { id: 'factory-gateway', name: 'Factory Gateway', runtime: 'openvino' },
  ].map(device => ({
    id: device.id, name: device.name, artifacts: {
      model: digest('vision-model-' + version), firmware: digest(device.id + '-firmware'),
      runtime: digest(device.runtime + '-' + (device.id === 'jetson-edge' ? version : '2.3')),
      commit: digest('commit-' + version).slice(0, 40),
    },
  }));
  const rules: Rule[] = targets.flatMap(device => {
    const base = {
      device: device.id, testVersion: 'v3', policyVersion: version === '2.4' ? 'v2' : 'v1',
      dataset: 'plant-vision-v4', maxAgeHours: 168, minSamples: 100,
    };
    return [
      { ...base, id: device.id + '-latency', name: 'Inference p95', test: 'latency', unit: 'ms', statistic: 'p95', op: 'lte', threshold: 40, mandatory: true, weight: 10 },
      { ...base, id: device.id + '-accuracy', name: 'Detection accuracy', test: 'accuracy', unit: 'ratio', statistic: 'ratio', op: 'gte', threshold: 0.94, mandatory: true, weight: 8 },
      { ...base, id: device.id + '-memory', name: 'Peak memory', test: 'memory', unit: 'MiB', statistic: 'max', op: 'lte', threshold: 512, mandatory: false, weight: 3 },
    ];
  });
  return {
    id: 'vision-' + version, name: 'Vision AI v' + version, targets, rules,
    tests: [
      ...targets.map(device => ({ id: device.id + '-suite', name: device.name + ' validation suite', minutes: 24, covers: rules.filter(rule => rule.device === device.id).map(rule => rule.id) })),
      { id: 'arm-bench', name: 'ARM model and latency smoke', minutes: 11, covers: ['arm-nvr-latency', 'arm-nvr-accuracy'] },
      { id: 'jetson-latency', name: 'Jetson tail-latency replay', minutes: 14, covers: ['jetson-edge-latency'] },
      { id: 'gateway-memory', name: 'Gateway memory sweep', minutes: 9, covers: ['factory-gateway-memory'] },
      { id: 'gateway-accuracy', name: 'Gateway accuracy replay with current policy', minutes: 17, covers: ['factory-gateway-accuracy'] },
      { id: 'parallel-retake', name: 'Parallel Jetson and gateway retest', minutes: 23, covers: ['jetson-edge-latency', 'factory-gateway-accuracy'] },
    ],
  };
}

function records(release: Release, now: number, update: boolean): Evidence[] {
  const regression = release.id === 'vision-2.4';
  const changed = ['arm-nvr-accuracy', 'jetson-edge-latency', 'factory-gateway-accuracy', 'factory-gateway-memory'];
  return release.rules.flatMap(rule => {
    if (update && !changed.includes(rule.id)) return [];
    if (regression && !update && rule.id === 'factory-gateway-memory') return [];
    const target = release.targets.find(item => item.id === rule.device)!;
    const wrongArtifact = regression && !update && rule.id === 'arm-nvr-accuracy';
    const wrongPolicy = regression && !update && rule.id === 'factory-gateway-accuracy';
    const failure = regression && !update && rule.id === 'jetson-edge-latency';
    const value = rule.unit === 'ratio' ? 0.973 : rule.unit === 'MiB' ? 367 : failure ? 56.8 : 31.4;
    const prefix = (regression ? 'V24' : 'V23') + (update ? '-R2-' : '-R1-');
    return [seal({
      schemaVersion: 1, id: prefix + rule.id, release: release.id, device: rule.device, requirement: rule.id,
      artifacts: wrongArtifact ? { ...target.artifacts, model: digest('vision-model-2.3') } : target.artifacts,
      test: rule.test, testVersion: rule.testVersion, policyVersion: wrongPolicy ? 'v1' : rule.policyVersion,
      dataset: rule.dataset, observedAt: new Date(now - (update ? 0 : 300_000)).toISOString(),
      run: prefix + rule.test, observation: { value, unit: rule.unit, statistic: rule.statistic, samples: 200 },
      source: { kind: 'demo', identifier: update ? 'Simulated corrective test run' : 'Simulated industrial vision fixture' },
    })];
  });
}

export function demoEvidence(release: Release, now = Date.now()): Evidence[] {
  return release.id === 'vision-2.4' ? records(makeRelease('2.4'), now, true) : [];
}

export function demoWorkspace(now = Date.now()): Workspace {
  const releases = [makeRelease('2.4'), makeRelease('2.3')];
  return { schemaVersion: 1, releases, evidence: releases.flatMap(release => records(release, now, false)) };
}
