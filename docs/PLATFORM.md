# Forge platform setup and acceptance

## Current evidence

The Forge source declares a Jira global Custom UI page, an account-owned Forge KVS workspace, three read-only Rovo actions and a native Rovo MCP module. The local adapter contracts exercise typed action input, connector errors and linked policy drift. The registered app passed official Forge lint and deployed the canonical manifest, most recently to development as 2.6.0. Forge confirmed installation in Jira on the approved demo site and reported the installation as up to date. In authenticated Chrome on the installed Jira app, Vision AI v2.4 reported a blocked release, an artifact fingerprint mismatch and 56.8 ms p95. After applying simulated retest evidence, the app reached Ready for human approval and reported agreement with the reference evaluator. A browser reload preserved both decisions in the audit table. Live connector claims still require their separate checks.

### Development installation record

| Item | Verified value |
| --- | --- |
| Environment | development |
| Latest development deployment | 2.6.0 |
| Site | one-atlas-zlrs.atlassian.net |
| Jira installation status | Up-to-date in Forge CLI |
| Manifest | Canonical manifest, including app.rovo |
| Demo site expires | 2027-03-02 |

[Open the development Jira app](https://one-atlas-zlrs.atlassian.net/jira/apps/6b9bcf8a-e7f2-4763-94ef-ac4a7058178d/53ef0c42-4e8f-4287-84af-85cd04e43ccb)

The Forge bundler requires TypeScript output. The project sets `--noEmit` only on the type-check command so the bundler can emit the server entry point. Forge installation advised connecting Confluence on the same site for cross-product scopes. The CLI confirmed the development Confluence connection. The authenticated Teamwork Graph Labs page returned a page-not-found sign-in redirect during validation.

| Surface | Development acceptance |
| --- | --- |
| Jira | A second Jira admin can install and launch the app. A standard member can open the demo. An imported release respects that member's work item permissions. |
| Teamwork Graph | A Jira release item linking an active Confluence policy page returns the pinned page. Changing the page policy marker changes the decision while the Jira-only run stays the same. A user denied access gets unavailable context and no approval-ready verdict. |
| Rovo | The Forge agent invokes a tool as the test user, accurately cites the returned IDs, and reports the same readiness as the UI for the same input and time window. |
| MCP | A workspace admin enables app tool exposure. An external client completes OAuth consent and invokes a read-only tool against the test site with matching UI findings. Check again on the judge installation. |
| Retest write | A user with Jira create permission previews and explicitly confirms tasks. A retry recovers the accessible issue keys. A denied user cannot create issues or retrieve protected keys. |
| Tenant boundary | A second account and separate installation see only their own workspace state. |

## Start on a developer site

Use the Node patch range required by the pinned Forge CLI. For Forge CLI 16, Node 24.22.1 is supported. Use a developer account with an approved Jira Cloud development site. Add Confluence and grant Jira and Confluence view permissions on that site to exercise Teamwork Graph. Use a project with a standard English-named Task type and writable Summary, Description and Labels fields for task creation.

```sh
npm ci
npm run build
npm run forge:check
npm run forge -- login
npm run forge -- whoami
# If this directory still has a placeholder ID, register it once.
npm run forge -- register "ProofGraph AI"
FORGE_DISABLE_ANALYTICS=1 npm run forge -- lint
npm run forge -- deploy --environment development
npm run forge -- install --environment development --product jira --site your-dev-site.atlassian.net
```

Complete login locally with the developer's own account. Keep credentials out of shell history, repository, logs and handoff notes. Register once. Keep the assigned ARI on subsequent development deployments and rerun the build after UI changes. For scope updates, use Forge install upgrade and approve the scope changes on the test site. Find **ProofGraph AI** in the Jira Apps menu. Temporary development installs are for the test team.

## Local manifest compatibility check

`npm run forge:check` checks the full manifest against the published package schema. The bundled schema in Forge CLI 16.0.0 and the tested next schema package reject the documented `app.rovo` property. For this specific known difference, the check separately validates the other manifest properties with the official packaged schema and verifies the canonical metadata length limits and read-only tool references locally. It does not modify the canonical manifest. Authenticated `forge lint` and development deploy passed with the canonical manifest. Verify a second installation and run the MCP tool live before claiming judge readiness.

If an approved pre-January 5 development test is blocked specifically by this property, produce an alternate manifest in a disposable checkout and use it only there. Keep the canonical metadata for the judge version. Under the official module documentation, the requirement takes effect January 5, 2027. [Rovo MCP compatibility date](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) · [Manifest metadata](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo-metadata)

```sh
npm run forge:check -- --compat-out /path/to/disposable-copy/manifest.compat.yml
```

## Jira policy evidence

Set `jiraIssue` on a release in an imported workspace to an accessible issue such as `EDGE-24`. The adapter reads the Jira work item as the invoking user. Completion status is context. A single optional `pg-policy-<version>` label pins the active organizational policy version against the workspace requirements. Multiple or malformed policy labels make the input incomplete. Only the trusted workspace config supplies the release's metrics and thresholds. A release with no Jira binding can run with its uploaded evidence and policy snapshot.

Forge isolates KVS by application installation. ProofGraph additionally keys workspaces by the authenticated account. Workspace reset deletes the proof workspace and its audit. It leaves confirmed Jira tasks and the minimal installation-level Jira request ledger intact so retries stay idempotent. Verify, import, approval and task creation are serialized per account using a conditional Custom Entity Store lease. The 75-second lease is longer than the 25-second UI invocation limit. If an invocation terminated during a Jira create, wait for Jira indexing and use the work item's `pg-retest-...` label to reconcile. Uncertain Jira POSTs retain their claims. Definitively rejected requests release their claims so project configuration and permissions can be corrected.

## Teamwork Graph policy link

1. Create a published Confluence policy page in the same Jira/Confluence cloud site. End its title with a version marker, such as `Industrial release qualification [PG policy p1]`. Treat every normative change as a new policy version and update the marker when publishing. The engine compares the marker, so an edit that keeps the marker is outside this contract.
2. Add the Confluence page URL as a link in the Jira work-item description. A Jira ADF inline card is verified to create the required Graph edge. In the [Teamwork Graph Query Builder](https://teamwork-graph.atlassian.com/query-builder), select the target site and validate [the persisted traversal](teamwork-graph-policy.cypher) with `jiraAri` and `pageAri` parameters of type ARI. Use the numeric Jira issue ID from the REST issue response and the numeric Confluence page ID. The ARI examples are `ari:cloud:jira:<cloud-id>:issue/<issue-id>` and `ari:cloud:confluence:<cloud-id>:page/<page-id>`. If the edge is still absent, check the site, indexed content, approved Graph scopes and access to both resources.
3. Save the query against the registered Forge app as an app contributor. If TWG Labs is unavailable, submit it through the official persisted-query registration endpoint on the site. Copy the assigned UUID to that Forge environment. Atlassian documents a propagation period of about one minute for new persisted queries.
4. Redeploy with the variable and install or upgrade the app. In your imported release, set `graphPageId` to the numeric page ID and retain `jiraIssue`. Query Key configuration is at the app environment level. An installer on the same registered app does not supply a personal token or register a new query.

```sh
npm run forge -- variables set --environment development PG_POLICY_QUERY_KEY YOUR_PERSISTED_QUERY_UUID
npm run forge -- deploy --environment development
```

The confirmation reads an exact Jira-to-Confluence edge and a published Confluence page as the current user. It uses the persisted key and typed ARI parameters. It requests only the page ID, lifecycle status and title. If this release requires Graph context, an empty or ambiguous traversal, stale policy marker, permission failure, timeout or missing persisted key prevents a successful approval. Jira-only releases can run without a Graph configuration. Teamwork Graph is in Preview and can omit unreadable rows and lag behind content changes. Record observed propagation and check the page and work item directly when diagnosing a mismatch. [Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/) · [Persisted queries](https://developer.atlassian.com/platform/teamwork-graph/persisted-cypher-queries/) · [Graph scope reference](https://developer.atlassian.com/platform/teamwork-graph/scopes/)

### Create a controlled test workspace

Use the retained measured CPU benchmark or generate a fresh run with the [benchmark runner](../benchmark-runner/README.md). The demo fixtures are useful for local walkthroughs. Approval of a Jira-linked release requires technical evidence explicitly marked measured or imported.

```sh
node --import tsx - EDGE-24 10000 > /tmp/proofgraph-linked-policy.json <<'JS'
const { workspace } = require('./src/domain.ts')
const [jiraIssue, graphPageId] = process.argv.slice(2)
const sample = require('./artifacts/inference/workspace-measured.json')
const current = sample.releases.find(release => release.id === 'patch-cnn-corrected')
Object.assign(current, { jiraIssue, graphPageId })
console.log(JSON.stringify(workspace.parse(sample), null, 2))
JS
```

Link an accessible test Jira issue and published Confluence page. Set the Jira label to `pg-policy-patch-qos-v1` and the page title suffix to `[PG policy patch-qos-v1]`. Reuse the original measurement timestamps and fingerprints. If the observations are outside the configured freshness window, produce a new benchmark. Use the resulting file with the workspace import.

### Verify the contribution of Graph context

Use a release whose technical evidence passes. Verify it against Jira with `graphPageId` omitted and the Jira label pinned to the current requirement version. Reimport the same data with `graphPageId` populated and verify the matched version. Update only the Confluence marker, allow the change to propagate and repeat both runs. Record the exact pinned and observed versions, decision IDs, timestamps, account permission conditions and URL or ARI of the link. Run the restricted account and recovery checks before calling this live evidence. The local contract suite exercises these transitions on controlled API response shapes.


### Live Teamwork Graph verification

On December 2, 2026 Pacific time, the documented query registration API returned HTTP 201 after the Labs sign-in page returned 404. The original GraphQL operation name was rejected by the gateway. The corrected `proofgraph_linkedPolicy` operation returned HTTP 200 without GraphQL errors and hydrated exactly one published page matching the configured ARI.

The Jira development installation used issue `PGGRAPH-1` and a private Confluence test policy page `3506187` on `one-atlas-zlrs.atlassian.net`. The Jira label stayed `pg-policy-patch-qos-v1`. Both releases used the retained Patch CNN measurements. Only the linked release supplied `graphPageId`. A temporary development build used a separate workspace storage key so the existing demo and its audit were preserved. The canonical development build 2.6.0 restored the normal workspace key with the Graph fix and removed the temporary diagnostics.

| Confluence marker | Jira-only control | Graph source | Graph-linked decision | Decision ID |
| --- | --- | --- | --- | --- |
| `patch-qos-v1` | Ready for human approval | Ready | Ready for human approval | `1bb2aea851a242f3d96edc90da49` |
| `patch-qos-v2` | Ready for human approval | Mismatch | Retest required | `8416f60f4fb7963847acf34caf8f` |
| `patch-qos-v1` restored | Unchanged inputs | Ready | Ready for human approval | `e6459c2ca2faa18da517a093ed69` |

The independent evaluator agreed in the Graph runs. Baseline and restored decisions had the same snapshot hash. No release approval was recorded. This live check used the owner account in development. A restricted-account repeat is still open.


### Production Teamwork Graph verification

The public judge link's Jira installation on `proofgraph-dev.atlassian.net` used the same registered Graph query. The site had Jira and Confluence products. ProofGraph itself was installed in Jira only. The saved query executed in the production Forge resolver as the authenticated site owner and returned the published Confluence policy linked by the Jira work-item description. The fixture was issue `PGGRAPH-1` (numeric ID `10000`) and Confluence page `360449`.

| Confluence marker | Graph source | Graph-linked decision | Production decision ID |
| --- | --- | --- | --- |
| `patch-qos-v1` | Ready | Ready for human approval | `1e4d067ee462352efa4e746a2276` |
| `patch-qos-v2` | Mismatch | Retest required | `42a7ea5c8799319e3972d8dc3e8e` |
| `patch-qos-v1` restored | Ready | Ready for human approval | `60b21193c0847b917d9cacb7c904` |

The Jira-only control remained ready during the policy drift. The linked baseline and recovery matched snapshot `fd1b50a9fc489e3a92b9568f8b98a2dc93b71e17e2acb024e0fc1cb0df9745bf`. The independent evaluator agreed and approvals remained pending. The live Graph runs used production 2.3.0 with the test owner's UI storage key isolated to protect the existing demo. Production 2.4.0 restored the normal workspace key and retained the Graph implementation and query configuration. The original demo showed 21 evidence records, and the post-deploy external MCP call `ac5108b86bf817c3276db4c540a5` returned the original ready snapshot and nine accepted evidence IDs.

## Rovo and Atlassian MCP

Open the Jira workspace with the same user who will invoke the tools and load the demo or import a workspace. In Rovo Chat, find **ProofGraph Release Assurance**. Start with “Verify release vision-2.4” and confirm the result presents requirement and evidence IDs. The actions expose release verify, retest planning and release comparison. The input adapters choose a fixed operation and verification mode and cap retrieval and retest budgets. The action response contains machine-readable findings and source IDs. Jira task creation stays in the Jira UI and requires explicit confirmation.

On 2026-12-02, the installed agent in the Jira sidebar verified the corrected `vision-2.4` demo on development 2.2.0. It returned `READY_FOR_HUMAN_APPROVAL` and `agreed`. The nine cited accepted evidence IDs matched a deterministic replay of the corrected demo. Use the Jira sidebar for this walkthrough. The standalone Rovo Home path reported an empty workspace.

For Rovo Studio, enable app tool exposure and add **ProofGraph Evidence** to a test agent on the installed site. For an external client, follow the Atlassian Rovo MCP Server setup, authorize using OAuth and select the correct approved Atlassian site. Discover the app tools, invoke Verify release with `vision-2.4`, and compare the readiness and finding IDs against Jira. Repeat with a user who does not own the same workspace. The manifest includes the `app.rovo` discovery metadata required from January 5, 2027. [Rovo agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/) · [Rovo MCP module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) · [Atlassian Rovo MCP Server](https://support.atlassian.com/atlassian-rovo-mcp-server/)

External MCP was verified on development 2.2.0 with Jira as the sole installation on the demo site. The OAuth-authenticated client listed all three tools and called `verify-release_development` with `{"release":"vision-2.4"}`. Decision `ef14d4aefbe3610b8bc6d540758d` returned `READY_FOR_HUMAN_APPROVAL`, `agreed`, nine accepted evidence IDs matching Rovo, and two rejected IDs with artifact and policy-version mismatches. Immediately after restoring Confluence, the same call briefly returned `-32014` while the Jira exposure toggle remained enabled. A later tool discovery and verification succeeded with both development installations present. Decision `8ca9473c72be2487e46b00e91e9e` matched the original snapshot, statuses and evidence. Four successive calls then returned `-32014`. Treat external MCP as unreliable with both products installed. The separate Jira-only production installation passed. See the verification record below. [Atlassian cross-product exposure issue](https://community.developer.atlassian.com/t/rovo-mcp-external-endpoint-returns-not-allowed-to-expose-its-tools-when-enable-tools-is-turned-on-while-the-app-is-connected-to-jira-confluence/103670)


### Production MCP verification

On December 2, 2026, the site owner installed production 2.1.0 through the signed judge link on the separate Jira site `proofgraph-dev.atlassian.net`. The app's external tool exposure was enabled for that Jira installation. An external OAuth client discovered `verify-release`, `generate-retest-plan`, and `compare-release-evidence`. It called `verify-release` with `{"release":"vision-2.4"}` on the synthetic demo.

| Jira demo state | External MCP decision | Independent verification | Jetson Edge p95 | Jira snapshot prefix | MCP decision ID |
| --- | --- | --- | ---: | --- | --- |
| Initial fixture | `BLOCKED` | `agreed` | 56.8 ms | `2e12ce9fef7c` | `046e0983c4d99785afa4e7ba0fb1` |
| After sample retest | `READY_FOR_HUMAN_APPROVAL` | `agreed` | 31.4 ms | `bc01884c05c6` | `25448c2a937a33f0988875ef43f2` |

The corrected call accepted nine evidence IDs and rejected two older observations for artifact and policy-version mismatches. Repeat call `4082b2276eca5365a1e4c28ce58b` matched the corrected snapshot, findings, and retest output. Both Jira audit rows showed approval as pending. This check used the same site owner's account and covered only the Jira-only production path.

## Judge distribution and Marketplace

Production 2.4.0 includes the Rovo caller and payload fixes and the Teamwork Graph operation-name fix. In the Developer Console, complete the public app details and data declaration before enabling sharing. The owner approved the public notice. External sharing is enabled and Forge returned a Jira-only installer. The signed link returned HTTP 200 and redirected an anonymous browser to Atlassian sign-in. The owner used the public installer to install production on the separate `proofgraph-dev.atlassian.net` Jira site. Forge listed installation `d42b75f5-bef4-4ffc-a412-e41a9b2a2b58` as production and up to date. An independent judge account has not installed it. Use a Jira site with Confluence content for the live Graph walkthrough. On the verified site, the Jira-only ProofGraph installation supported both the Graph read and external MCP. See the [judge installation record](../submission/JUDGE_INSTALL_LINK.md). Use a non-expiring judge install and never require a developer credential.

Forge says a Marketplace-submitted or licensed app cannot also be shared via the same installation-link path. Preserve the unlicensed judge install and confirm with the organizers whether a second app registration built from the identical source is acceptable for a later Marketplace review. Track exact matching commits and independent registrations if that route is approved. An application to Marketplace, an approved listing and a published listing are distinct states. [Share a Forge app](https://developer.atlassian.com/platform/forge/distribute-your-apps/) · [Marketplace listing](https://developer.atlassian.com/platform/marketplace/listing-forge-apps/) · [Codegeist rules](https://codegeist2026.devpost.com/rules)
