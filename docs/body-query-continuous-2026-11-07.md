# Continuous Query Measurement Control

## Actual Result

Previous continuation b6f5a036c was progress: complete-tile roots were verified
and unstable before/after timing was rejected. This continuation removes host
submission gaps from a fixed repeated-workload control, not from the engine.

Guarded child832 exited0 in2.858s on RTX3060Ti/D3D12 driver32.0.16.2114.
One encoder submits64 unchanged complete11,463-query dispatches, with64
independent output buffers and128 timestamp endpoints. Every output matches
the retained canonical roots byte-for-byte:733,632 checked root records.
Zero-direction, omitted dispatch and tails pass; GPU/cleanup errors are empty.

The GPU endpoint span is23.920640ms; dispatch-duration sum23.855104ms;
the enclosing CPU queue fence is27.6977ms.33 dispatches have equal begin/end
timestamps and remain null/unmeasurable. Stability is FALSE, early/late
medians null, and no performance or ordinary-render acceptance is granted.
The sum is not an exact allocation of the short dispatches' cost, and dividing
it by64 is not a representative scene/frame timing.

All128 raw timestamps have their low16 bits zero. This is consistent with
Dawn's documented timestamp quantization mask0xFFFF0000, not proof of the
installed build's toggle configuration. The primary sources inspected were
[Dawn Constants.h](https://github.com/google/dawn/blob/main/src/dawn/common/Constants.h)
and [Dawn Toggles.cpp](https://dawn.googlesource.com/dawn/+/refs/heads/main/src/dawn/native/Toggles.cpp).
Do not infer free GPU work from equal endpoints or attribute the earlier
20.906-to3.146ms drift to this65.536us granularity alone. No clock, counter,
security or timestamp-precision policy was changed.

## Code And Reproduction

`tools/body-query-profile-dawn.mjs --continuous` reuses existing pinned inputs,
source, resources and cleanup. It compiles only the original pipeline, ends
each compute pass, resolves all queries at aligned offset0 after all64 passes,
and waits once for the workload. Copies/readbacks and controls follow it.
The optional mode is routed by the existing owned wrapper:

```powershell
& ./native/tools/profile-dawn-sky.ps1 -Standalone -BodyProfile -BodyContinuous `
 -Capture .air-agents/sky-fusion-217-20261106.airspc `
 -OriginalCapture C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc `
 -RayDump .air-agents/solar-input-records-20261106/7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596-vulkan-repeat-00-solar-input-tile-0005.airrays `
 -DawnModule .air-agents/dawn-node-062/node_modules/webgpu/index.js `
 -RootQueries .air-agents/body-query-runtime-artifacts-20261106/queries.bin `
 -OutputDirectory FRESH_DIRECTORY
```

Do not repeat this unchanged control. The6GiB/120s/256MiB job guards remain.
The passive clock observer closed its owned child, retained15 rows, and made
no setting changes.100ms host-receipt samples are not per-pass clock evidence.

`tools/body-query-continuous-readback.mjs` requires all64 dense exact outputs,
valid finite reference roots, poison tails, ordered bounded BigInt timestamp
differences and a containing host wall. Fixed stability gates require all
durations measurable, <=5% early/late median drift, and nearest-rank
p95/p05<=1.1. Even stable results never enable FPS/speedup acceptance.

## Evidence And Limits

`docs/evidence/body-query-continuous-20261107/index.json` maps75 artifacts to12
SHA-addressed compressed blobs, avoiding64 duplicate root files. Raw report:
`7c16a4ad204ab415bcb1ac77ee02ef7ad9eb71eea21e916ee9c94d11bc4713b5`.
Retained-evidence tests recompute every artifact hash and the complete analysis.

48 focused tests pass/0skip across continuous/profile/stage/clock/owner checks;
the modified runner passes Node syntax checking. Independent read-only review
found no integration errors. This is not full-suite, browser image, Vulkan,
Metal, native parity, whole-frame or production performance acceptance.

Next measure coarse complete captured transport/frame intervals, preserving
actual resource dependencies and source quality; short individual Dawn
timestamp intervals are inadequate here. Do not continue warmup/batch sweeps,
disable precision policy, or promote the rejected caches. The main goal stays
active; no ordinary rendering or deployment changed in this checkpoint.
