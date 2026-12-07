# ProofGraph AI

**Cost-Aware Evidence Query Engine for Trustworthy AI Releases**

Every release. Every decision. Proven.

AI release engineers can use ProofGraph to find which device targets have valid release evidence, which hardware missed a policy, and which tests to rerun within their budget. Evidence is pinned to the model, firmware, runtime, commit, test, dataset and policy. Jira completion gives workflow context. Human approval is a separate action.

## Try the product

```sh
npm ci
npm run dev
```

Open the local address and choose **Open demo workspace**. Verify Vision AI v2.4, inspect the Jetson p95 violation and retired ARM evidence, then open Retest and import the simulated corrective evidence. Verify again to see **Ready for human approval**. Vision AI v2.3 provides a passing comparison release. Local preview uses the same decision service as the Forge resolver with browser-local storage.

The [judge guide](JUDGE_GUIDE.md) covers the workflow and measured ONNX case. Use [platform setup](docs/PLATFORM.md) for development installation. Install the distributed Jira app using the [official Forge installer](submission/JUDGE_INSTALL_LINK.md).

## Reproduce

```sh
npm run typecheck
npm test
npm run build
npm run e2e
npm run benchmark -- /tmp/proofgraph-optimizer
node --import tsx benchmark-runner/verify.mts
```

See the [technical report](docs/TECHNICAL_REPORT.md), [experiment protocol](experiments/PROTOCOL.md), [ONNX runner](benchmark-runner/README.md), and [evidence ledger](EVIDENCE_LEDGER.md). The retained artifacts identify the development revisions that produced them. The public repository starts from a Codegeist source snapshot. Optimizer inputs are synthetic. Inference timings are measured on the stated device.

## Architecture

```mermaid
flowchart LR
    UI["Jira release workspace"] --> S["Release service"]
    R["Rovo and MCP read tools"] --> S
    Jira["Jira asUser"] --> S
    Graph["Persisted Teamwork Graph query"] --> S
    KVS["Account-owned workspace and audit"] <--> S
    S --> P["Typed plan and cost model"]
    P --> E["Optimized evaluation"]
    S --> O["Independent reference"]
    E --> C["Reconcile findings"]
    O --> C
    C --> D["Decision and retest plan"]
    D --> H["Human review"]
```

The planner chooses a single-pass scan, release index or requirement index. Indexes retain stale candidates so the engine can explain each rejection. The reference evaluator independently rescans the evidence. An active organizational policy version may change the decision. Missing or inaccessible required context keeps the release from clearing. Retest planning first solves minimum-cost mandatory cover, then spends the remaining budget on marginal weighted coverage and exposes an exact comparator.

A content digest identifies records and detects alteration against the expected digest. Measurement validity depends on the trustworthiness of the source. Import reports your team can independently substantiate. Deployment stays in the team's release process.
