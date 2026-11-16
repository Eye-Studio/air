# Pipeline Preparation In Scene Diagnostics

Runtime export follow-up: `browser-preparation-api-2026-11-16.md` now verifies
the actual download and active-bank preparation snapshot. Earlier unverified
runtime-export limitation below is historical; GPU/FPS limits remain unchanged.

Actual existing QA Rocket launch was observed at788x559render/1577x1119display,
scale2/freecamera. Preview rendered while core compiled; v3 active/v4 queued,
DEMcollider resident and imagery prepared. No user tabs other than QA changed.
Initial approximately1s RAF and65.7ms GPU were NOT steady normal-clock FPS.
After tab activation, the mixed rolling sample showed10.62ms GPU and49.65ms
RAF; later background samples again included1s intervals. One timestamped NVIDIA
query observed1905MHz graphics/7001MHz memory; it does not qualify every sample.
No causal shader/FPS fix is inferred. Existing downloaded CPU diagnostic lacked
the exact active pipeline-preparation stage; scene remains running, no reload.

## Change

`rhi/webgpu-pro-pipelines.js::getPreparationStatus` exposes an immutable snapshot
of the ACTIVE source bank: relief capability, cloud mode and existing stage
records (queued/preparing/ready/error/cancelled with existing CPU timestamps).
`rhi/webgpu.js::getPipelinePreparationStatus` forwards it; browser scene export
adds `renderer.preparation`. No shader source, URL/query or GPU readback is added.
No compiler request, queue wait, timestamp query or per-frame allocation occurs
from export. Snapshot is read only on the existing explicit download click.

## Verification And Limits

Tests cover frozen rows, repeated reads causing no GPU/mock/compiler activity,
host forwarding/missing RHI and existing diagnostic export privacy/lifecycle.
This is CPU pipeline-preparation timing, not isolated compiler CPU time, GPU
completion or device execution. Completed rows retain the existing durations;
unfinished rows remain unfinished. Only active bank is exported, not history of
every cached bank. Current live page predates this additive method and was NOT
reloaded just to obtain a new receipt. New runtime-export verification remains
open. No root build/server restart or production deployment in this batch.
