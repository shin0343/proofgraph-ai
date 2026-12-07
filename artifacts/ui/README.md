# Local product footage

These images and the 30.56-second silent video show the local Chrome preview executing the ProofGraph service against simulated Vision AI hardware evidence. The demo source and local engine are visible in the UI.

| Artifact | Workflow |
| --- | --- |
| [Onboarding](onboarding.png) | Start the isolated fixture workspace |
| [Release overview](overview.png) | Review the failed Jetson p95 check and two required evidence gaps |
| [Fingerprint trace](stale-evidence.png) | Compare the received and expected model fingerprints |
| [Validation matrix](validation-matrix.png) | Inspect results across all deployment targets |
| [Evidence graph](evidence-graph.png) | Trace a release, a target and its observations |
| [Query plans](query-plans.png) | Compare execution strategies and observed engine work |
| [Retest planner](retest-plan.png) | Review budgeted mandatory coverage |
| [Ready for human approval](ready.png) | Import simulated corrective evidence and reverify |
| [Decision audit](decision-audit.png) | Inspect proof, snapshot and history |
| [Mobile layout](overview-mobile.png) | Review the 390 px viewport |
| [Browser walkthrough](local-walkthrough.mp4) | Follow the blocked-to-ready workflow |

With the local dev server running, reproduce screenshots using `npx tsx tests/ui/capture.mts`. Playwright uses its installed Chromium by default. Set `PROOFGRAPH_CHROME` to use an existing Chrome executable. Set `PROOFGRAPH_RECORD=1` and install Playwright FFmpeg to record the browser session.

```sh
npx playwright install chromium ffmpeg
npm run dev
```

```sh
PROOFGRAPH_RECORD=1 npx tsx tests/ui/capture.mts
ffmpeg -i artifacts/ui/local-walkthrough.webm -c:v libx264 -preset medium -crf 22 -pix_fmt yuv420p -movflags +faststart artifacts/ui/local-walkthrough.mp4
```

Browser acceptance checks passed in Chrome 158.0.8127.91. The test suite covers version mismatch inspection, filtered matrix, evidence graph, query candidates, feasible and infeasible budgets, preview confirmation, revalidation, audit approval and reload, comparison, invalid import, replacement cancellation, reset, and mobile layout. Axe reported zero violations in the WCAG 2.0 and 2.1 A/AA rules checked on the mobile overview, matrix and retest views.

Live Jira installation and the narrated, public Codegeist video are separate release gates.

The final browser suite adds an end-to-end import of the independent ONNX evidence fixture. It checks that the redundant export blocks, the corrected export needs measurements, and the uploaded correction reaches human review. Four Chrome tests passed.
