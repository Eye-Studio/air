# Primary Terrain Regression Triage

The serial whole-suite attempt was stopped deliberately, not accepted. Its local
log is `.air-agents/terrain-primary-full-tests-20261113.log`. Session86374 ended1;
owned PID8108 was identity-checked before stopping; no child processes remained.

## Current Fix

`character-rhi-retirement.test.mjs` extracts production disposal into an isolated
VM. The new primaryMeshPreparation/primaryMeshPass locals were missing from that
fixture, causing five ReferenceErrors before the intended failure scenarios.
Add the actual null-default state, without removing retirement assertions.
New positive control keeps primary preparation pending, proves no early fence or
buffer retirement, releases it, and proves primary disposal occurs after fence.
All six targeted tests pass. This is a host lifecycle check, not GPU loss proof.

## Pre-existing Failure

`cascaded-sun-shadow-host.test.mjs` fails at its historical source reconstruction:
`Unreviewed secondary origin host revision`. Calling restoreBeforeSkyQueryHost
on `git show 4051fb8d6:rhi/webgpu.js` gives the SAME failure as current HEAD.
Therefore this particular failure predates primary-mesh integration. No hash,
archive or assertion was changed to hide it.

## Still Open

The interrupted suite also reports optical archived source/module mismatches.
The shared static128 decoder intentionally changed; historic evidence must keep
its original bytes and must not be relabeled current GPU acceptance. Current
focused static-consumer and owned-full-RHI GPU receipts do not requalify all
optical transport variants. Classify each remaining mismatch before migration.
No full-suite pass, browser terrain image, FPS fix or production rollout claimed.
