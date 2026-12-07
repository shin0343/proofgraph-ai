# Cost-Aware Evidence Query Processing for Verifiable AI Release Assurance

## Abstract

ProofGraph evaluates a release against per-device evidence contracts. Its planner selects one of three physical retrieval paths. A separately implemented evaluator examines the same input, and the decision service reconciles their findings before allowing human approval. A locally measured CPU case shows a marked inference latency regression with effectively equivalent model output. Synthetic hold-out results quantify correctness and identify workloads where retrieval optimization does and does not improve end-to-end latency.

## Problem and related work

A test workflow can finish after the underlying model, firmware, runtime, commit or dataset changes. A mean latency can also hide slow calls on a single device target. Evidence qualification is an explicit retrieval and decision problem with version, time, scope and authorization constraints. Existing Jira test-management apps and JSM risk assessment address adjacent workflows. See [competitive research](COMPETITIVE_RESEARCH.md) for documented overlap.

## Model and verification semantics

A release identifies targets and mandatory or optional requirements. Each target pins model, firmware, runtime and commit. Each requirement specifies a versioned test, dataset, freshness window, statistic, units, minimum sample count, comparator and threshold. Evidence binds a versioned run and declares a provenance class. Its canonical SHA-256 digest detects payload drift against its retained digest.

The engine matches evidence on release, device and requirement before validating the technical and policy tuple. Identical observations for the same run collapse. Contradictory observations for a run, or distinct measurements tied at the latest timestamp, produce a conflict. Newer valid observations supersede older runs. Invalid candidates remain visible with reasons. The engine evaluates explicitly declared p95 independently from mean. The measured runner checks p95 against raw samples with the nearest-rank definition. Arbitrary imported aggregates require upstream attestation or review. Source authenticity and time integrity require organizational controls.

Ready requires independent agreement across the full release, all mandatory evidence passing and all configured context being available and current. Required policy violations block. Missing and stale items require retest. Conflicts, query caps, insufficient scope and denied or incomplete required context yield an unknown decision where appropriate. Human approval and task creation recheck the current snapshot. The app performs no model deployment.

## Planning and retest optimization

The full scan groups matching rows in one pass. The release index reduces storage scope. The requirement index narrows a selected release to matching rule and target buckets. The cost model adds calibrated milliseconds for scanned rows, keyed lookups and validation. It refreshes previously observed counts against the active index before execution. Local calibration and the query trace disclose scope and row counts. Atlassian API requests occur at the integration boundary. The experiment measures no Jira or Graph network savings.

The reference evaluator filters the evidence independently for each rule and checks observation semantics separately. Full validation includes both paths. Snapshot index construction is reported separately. For a maximum of 16 test candidates, the planner finds a cheapest mandatory cover, then spends remaining budget greedily by marginal weighted coverage per minute. Exhaustive enumeration yields a comparator and optional coverage gap.

## Synthetic results

Run on Apple M5 Pro, arm64, Node 22.15.1. Development contains 1,200 seeded cases. An independent seed range adds 144 hold-out cases. All 1,344 matched the fixture expectation and reference evaluator. No injected unsafe readiness or false non-ready case occurred in this support envelope.

| 100,000-record workload | Scan + verifier p95 | Release index p95 | Requirement index p95 | Adaptive p95 | Adaptive candidate rows |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sparse, one policy | 0.700 ms | 0.428 ms | 0.432 ms | 0.454 ms | 2 |
| Dense, one policy | 1.080 ms | 1.055 ms | 0.540 ms | 0.539 ms | 2 |
| Sparse, all policies | 3.564 ms | 3.071 ms | 3.126 ms | 3.090 ms | 12 |

At 100k, the adaptive path reduced p95 by 50.1% relative to one-pass scan in the dense selective workload. The sparse one-policy and broad cases showed about 35.1% and 13.3%. The adaptive and fixed requirement-index p95 were nearly identical in the dense slice. The release index was faster in both sparse workloads. The full-release reference scanned 900,000 row/rule pairs in the large scenario, and the harness used a raised local limit for this scaling test. Index construction for 100k records took about 13–17 ms in separate measurements, above warm query p95.

On 120 retest instances, 74 admitted mandatory cover in budget and the planner provided all 74. Random, risk-only and cost-only selection reached that standard in 9, 29 and 17 of the same 120 trials. The full matrix exceeded all budgets. Optional greedy coverage owed a nonzero exact gap in 10 trials, at most 6 risk-weight points. The trial does not establish a uniform reduction under matched optional coverage.

![Synthetic p95 chart](../artifacts/optimizer/optimizer-p95.png)

## Measured regression

An original lightweight ONNX image CNN runs on a MacBook with Apple M5 Pro, 48 GiB RAM and ONNX Runtime 1.32.0 CPU Execution Provider. Use 300 measured calls for each artifact after warm-up. The generated input corpus is synthetic. The p95 baseline was 1.745 ms, the redundant-branch candidate was 20.750 ms and the corrected artifact was 1.754 ms. The candidate exceeded the 4 ms policy while maximum measured score drift was 1.19e-7. The service blocked that release and rejected carry-forward evidence from a different artifact. It accepted the repaired candidate only after receiving new measurements with the correct fingerprint.

![Measured CPU latency chart](../artifacts/inference/cpu-tail-latency.png)

## Limits and reproduction

Synthetic distributions do not establish network performance, certainty on unseen policies, or value on a production workload. Measurements come from one host and one run. Inference results describe a controlled regression of an original model with synthetic frames. No accelerator, real device fleet, labeled accuracy or real deployment validation was measured. Cross-product benefit awaits the live Graph A/B case. Account ownership is deliberately narrow. Forge quotas constrain interactive datasets.

Use the [query protocol](../experiments/PROTOCOL.md), [ONNX reproduction](../benchmark-runner/README.md), and [raw evidence ledger](../EVIDENCE_LEDGER.md). Measured source revision is 77d543940e54ec4767ef2af717022fb020b05ceb. This technical report describes a project experiment.

### Replication

An earlier retained run against source revision 15fb214 had similar decision and timing behavior. Dense selective p95 was 1.117 ms for the scan, 0.631 ms for the adaptive path and 0.624 ms for the static requirement index. Inference p95 was 1.898 ms before the regression, 22.770 ms in the candidate and 1.844 ms after correction. The [earlier traces](../artifacts/replication/15fb214/) document the variation across runs.

The timing tables report ordered-sample percentiles. At 25 query repetitions, the empirical p99 is the maximum and cannot establish a production tail guarantee. Requirement freshness is version-based. Measurement time uses a separate relative evidence-age window.
