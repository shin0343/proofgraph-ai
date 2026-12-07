# Engineering decisions

| Decision | Trade-off |
| --- | --- |
| Forge Custom UI and KVS | Native Jira deployment with installation-scoped storage. Interactive workspace has explicit byte and row limits. |
| Candidate indexes retain stale records | Reviewers can trace exact provenance and rejection reasons. |
| Independent full scan | The reference evaluator uses a separate policy implementation. Independent checks add latency and can dominate wide scans. |
| Exact mandatory cover, then greedy optional coverage | At most 16 tests keeps the exact comparison bounded. Optional greedy allocation can be suboptimal. |
| Typed organizational version markers | Requirements are traceable to a Jira issue or Graph object. Policy owners are responsible for maintaining the version markers. |
| Account-owned evidence | Reduces workspace exposure. Team-wide sharing requires explicit future ACLs. |
| Persistent Jira write claims | Ambiguous attempts are reconciled through Jira's exact label before further writes. |
| Separate simulation and real CPU experiment | The fixture is suitable for onboarding. The CPU experiment provides reproducible measured regression. |
| Working name ProofGraph AI | Formal trademark clearance remains open before external listing. |
