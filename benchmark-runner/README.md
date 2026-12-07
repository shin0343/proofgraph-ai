# Reproduce the inference evidence

This experiment executes an original four-layer patch CNN in ONNX Runtime on an Apple Silicon CPU. The redundant export computes the same normalized output through twelve identical towers. The corrected export restores one tower. The input frames are procedural, and the model weights are seeded. The output check measures score equivalence across graph exports. Camera accuracy, field performance and other accelerators require separate runs.

## Run on a native Apple Silicon Mac

From the repository root, use Node 22.12 or newer and CPython 3.11:

```sh
npm ci
python3.11 -m venv .venv
.venv/bin/python -m pip install -r benchmark-runner/requirements.txt
MPLCONFIGDIR=/tmp/proofgraph-matplotlib .venv/bin/python benchmark-runner/run.py --output /tmp/proofgraph-inference
node --import tsx benchmark-runner/verify.mts /tmp/proofgraph-inference
```

The runner verifies that the benchmark source matches `HEAD`. An explicitly supplied `--allow-uncommitted` uses and labels a source-content SHA-256 instead. The tool records the selected reference in the evidence and summary. Timing varies by machine and run. The verification script expects the predefined pass/block/pass result and reports a mismatch if the declared threshold differs from the measured results on the new host.

## Reproduce the app workflow

1. Import [workspace-before-retest.json](../artifacts/inference/workspace-before-retest.json).
2. Verify **Patch CNN 1.0 · baseline**. The stored run meets both policies.
3. Verify **Patch CNN 1.1 · redundant export**. The fingerprint from the earlier model appears as rejected evidence. The current measurement exceeds the p95 policy.
4. Verify **Patch CNN 1.2 · corrected export**. Before you attach the run, the missing measurements produce a retest plan.
5. Import [corrected-evidence.json](../artifacts/inference/corrected-evidence.json) and verify the corrected release again. The two current observations clear the checks for human review. The corrected artifact has its own model digest.

The accepted evidence has kind `measured`. A copied baseline measurement with a reassigned release ID has kind `imported` to exercise rejection. Its measurement and baseline pins remain intact. The runner's host platform hash is derived from OS and hardware metadata as a stand-in for the workspace firmware field. The runtime hash binds the settings and native library digests. Evidence freshness is defined by the fixture contract and marked in the rules.

## Inspect the retained run

- [Protocol and pinned thresholds](PROTOCOL.md)
- [Per-variant results, source fingerprints and host](../artifacts/inference/summary.json)
- [Raw monotonic timing measurements and scores](../artifacts/inference/samples.csv)
- [Latency comparison chart](../artifacts/inference/cpu-tail-latency.png)
- [All valid measurements](../artifacts/inference/workspace-measured.json)
- [All measurements with stale-carry-forward fault](../artifacts/inference/workspace-stale-carry-forward.json)

The independent check recomputes p50, p95 and p99 from raw CSV, recomputes output drift and model hashes, imports the before snapshot in the shared service, verifies rejection and blocking, and attaches the correction evidence through the same endpoint the UI uses.
