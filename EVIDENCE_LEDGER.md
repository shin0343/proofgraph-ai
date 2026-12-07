# Evidence ledger

| Claim | Raw or executable evidence | Limits |
| --- | --- | --- |
| Oracle agreement and readiness fault detection | [Seed-level results](artifacts/optimizer/correctness.json), [generator](experiments/run.ts), [tests](tests/engine.test.ts) | 1,200 development and 144 hold-out synthetic cases, supported policy types |
| Query latency and row work | [Raw CSV](artifacts/optimizer/latency.csv), [summary](artifacts/optimizer/summary.json), [cost calibration](artifacts/optimizer/calibration.json) | Reused local index, measured separately from build and network |
| Retest feasibility and optimality | [All 120 results](artifacts/optimizer/summary.json), [planner](src/engine/retest.ts) | Seeded local coverage workloads |
| Actual CPU latency and repaired workflow | [Measured summary](artifacts/inference/summary.json), [900 timed samples](artifacts/inference/samples.csv), [runner verification](benchmark-runner/verify.mts) | Original model with synthetic frames on one Apple CPU |
| Actual Jira development install and workflow | [Forge deployment record](docs/PLATFORM.md) | Canonical 2.0.0 install. Hosted blocked-to-ready demo and audit persistence passed. Live bonus integrations remain open. |
| Platform contracts | [Adapter tests](tests/platform.test.ts), [manifest](manifest.yml), [setup guide](docs/PLATFORM.md) | Local validation; site authorization and typed context need live proof |
| Approval and idempotency | [Service tests](tests/service.test.ts), [threat model](docs/THREAT_MODEL.md) | Real Jira permission and concurrent surface need installed testing |
| Contest eligibility and positioning | [Official rules](https://codegeist2026.devpost.com/rules), [competitive research](docs/COMPETITIVE_RESEARCH.md) | Registration and final entry pending owner action |

Experiment source revision is 77d543940e54ec4767ef2af717022fb020b05ceb. Generate new traces from the submitted revision after any engine changes.

The [earlier retained run](artifacts/replication/15fb214/) contains the first recorded optimizer and inference traces. The canonical artifacts were regenerated after the interactive and integration code was committed and passed the same raw-data and service verifier.

The [intermediate replication](artifacts/replication/2c9f2db/) records a sandboxed rerun. Its CPU timing was measured, while detailed hardware fields were restricted by the sandbox. The primary run includes verified host metadata.
