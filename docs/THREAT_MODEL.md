# Threat model

The browser, Rovo/MCP payloads, Jira text and uploaded reports are untrusted. Forge invocation identity and Jira asUser authorization define the platform boundary. Workspace data is private to the current account and installation. Treat external links and evidence metadata as data. Versioned typed labels are the only Jira inputs that can alter required evidence.

Protect release decisions from stale evidence, evidence substitution, unit errors, repeated runs, forged ready states and partial connector results. Bind technical evidence to artifact fingerprints, target devices, dataset, test and policy versions. Hashes identify content and detect mutation against an expected digest. A caller with upload access can generate a valid hash for fabricated measurements. Imported evidence requires independent human review.

Limit requests, storage size, search space and output. Keep mutation permissions confined to a confirmed UI operation. Persist a write claim before Jira side effects and reconcile uncertain attempts before further writes. Record failures with safe codes. Keep secrets in Forge environment configuration and avoid logging raw inputs. Account-owned snapshots and exports are sensitive. Use reset/delete controls and follow uninstall retention documentation before distributing the app.

The recorded approval is a workspace-owner sign-off for the active snapshot. Organizational release authority and segregation of duties are handled by the surrounding process. Jira-hosted access and authorization must be verified with a second account.
