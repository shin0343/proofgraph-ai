# Judge guide

## Jira installation

Use the [official Forge installer](submission/JUDGE_INSTALL_LINK.md) for production 2.4.0. The installer requires Atlassian sign-in and a Jira Cloud site administrator. Use Jira Cloud and a user who has access to the installed app. A site administrator installs the app. The simulated workspace needs no Jira issues, Teamwork Graph configuration, Rovo or API token. Jira work-item creation requires the user's project permission and a Task issue type. See [platform setup](docs/PLATFORM.md).

## Three-minute walkthrough

1. Open ProofGraph AI in Jira Apps. Select **Open demo workspace**.
2. Verify **Vision AI v2.4**. Find the blocked decision, Jetson Edge inference p95 above 40 ms, ARM model mismatch and Factory Gateway policy-version mismatch.
3. Inspect evidence and the query plan. Compare estimated candidates, selected plan, actual candidate rows and independent reference work.
4. Open Retest and reduce the budget below mandatory cost. Restore a feasible budget and load simulated corrections.
5. Verify again and record workspace-owner human approval. Use the audit to review the original decision and replacement.

Choose Vision AI v2.3 for a passing alternative and compare the versions to see changed artifacts. **Reset workspace** clears your state. Export uploaded evidence first if you need it.

## Measured CPU example

Follow the [runner guide](benchmark-runner/README.md) to load the measured workspace and corrected evidence from artifacts/inference/. The candidate violates a latency contract and has nearly identical output to the baseline. The corrected candidate needs a new artifact-bound observation. The command-line verifier replays at measurement time so its result is reproducible after evidence expires.

## Live context and agents

Use the exact policy markers and OAuth setup in [platform setup](docs/PLATFORM.md). A linked active policy page with a different version can require fresh evidence. For Rovo, request verification with a release ID in your workspace. Enable the site's app MCP tool exposure for a compatible client and consent as the same user. Confirm the deployment's live results before entering bonus categories.

## Troubleshooting

Check decision details for budget exhaustion, contradictory records, permission denial or incomplete required context. Use a release without configured Graph to exercise Jira-only verification. For an uncertain Jira write, search for the reported retest label before retrying. Please contact the entrant through the Devpost submission thread.
