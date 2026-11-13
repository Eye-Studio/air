# Full-RHI sphere-content mutation

Actual D3D12 child27452 completed exit0/167.476s, zero GPU errors/fallback
diagnostics.512x320 real framegraph with1024x640 ready spatial presentation.
An existing real sphere slot is controlled at20->40->20m in front of the camera,
radius3m. Raster Rocket remains explicitly excluded. Clock and sample tick fixed.
No new shader or synthetic depth helper is inserted.

42history frames: each of3cohorts executes12warmup phases then2reuses. Actual
content generations5/6/7 reset each cohort, while all other554B fingerprint
bytes remain identical. At phase0 and13, a subsequent canonical frame supplies
stored HDR and display reference. All6HDR comparisons pass the unchanged gate;
3reset pairs are byte-exact. Largest completed-reuse absolute RGB error is
0.00006103515625. All6display pairs are exact. Changed geometry changes HDR;
restored geometry restores the complete original HDR byte-for-byte.

Independent review limitation: changed HDR does not independently certify the
center-ray primary depth/primitive identity. Shadows/reflections can also change
HDR. Treat this as real sphere-content mutation/reset coverage, not a direct
Gbuffer-depth witness. Positive primary-producer/texture admission remains open.
This is not ordinary Rocket/browser FPS, balanced cost, moving-camera reuse,
native parity or a startup fix. No defaults/server/deployment changed.

## Presentation Race Found And Corrected

First attempt child2552 exited1/248.988s with Array buffer allocation failed.
Its saved first reset HDR pair was exact, but display differed in9248channels.
Lazy upscale compilation completed between the compared frames. A failed
deepEqual on multi-megabyte Buffers tried to generate an excessive diff.
The corrected driver explicitly awaits `rhi.prepareUpscalePresentation()` before
comparison and uses bounded boolean Buffer.equals assertions. The second actual
run above retained the same display resolution/upscaler and passed.

`rhi/webgpu-pipelines.js` prepareUpscalePipeline waits for the existing cached
promise; it does not create another compiler path. RHI's explicit preparation
rejects during an active frame/after disposal. Ordinary demand-driven behavior
is unchanged. Host tests cover readiness, missing/stopped pipeline and disposal.

## Evidence

`evidence/solar-managed-mutation-rhi-20261114/gpu.zip`: terminal owner,42keys,
12HDR buffers,12display buffers/PNGs, report, source provenance/executed driver.
Large relief payload remains local, not duplicated. Replay recomputes all HDR
metrics, tests generation-only key changes, reset/reuse and image nonvacuity.
Source control: tools/helpers/solar-primary-mutation.mjs; driver flags:
AIR_ATMOSPHERE_SOLAR_HISTORY_RHI=1, AIR_SOLAR_HISTORY_MANAGED_RHI=1,
AIR_SOLAR_HISTORY_MUTATION_RHI=1. Use the same command shape as
solar-managed-full-rhi-2026-11-14.md with a fresh output directory.
