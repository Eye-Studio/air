# Specular Backend Checkpoints

## Scope And Method

Successor to `specular-output-differences-2026-11-05.md`. This is diagnostic
evidence, not an Earth performance fix or browser/native parity acceptance.
Production shaders, scene defaults and the running game were not changed.

`rhi/specular-stage-probe.mjs` plans bounded selected-record copies. The native
`specular-replay` CLI independently admits that plan and derives semantic word
offsets from the captured WGSL using Naga. EVERY stage must have the same ABI.
Limits: 16 points, 16 stages, 16 KiB record stride, 1 MiB readback. Full view,
stereo offset, partial edge tiles, unique ownership and scratch extents are
checked. No browser runtime checkpoint hook is implemented by this milestone.

Explicit mode (paths are examples; output directory must not exist):

```text
node tools/build-specular-stage-probe-plan.mjs CAPTURE POINTS_JSON NEW_PLAN
specular-replay.exe CAPTURE vulkan probe-stages PLAN NEW_ABSOLUTE_DIRECTORY
specular-replay.exe CAPTURE dx12 probe-stages PLAN NEW_ABSOLUTE_DIRECTORY
node tools/compare-specular-stage-probes.mjs PROBE_A PROBE_B REFERENCE_A REFERENCE_B PLAN NEW_REPORT
```

Probe mode alone adds COPY_SRC to group2:0, splits pass boundaries after each
stage/tile and copies selected records before scratch reuse. GPU timing is
disabled: this altered schedule is not a cost measurement. Normal replay keeps
its original grouped schedule. Readback starts poisoned; missing writes reject.
The comparator requires the original complete plan, backend/reference identity,
matching ABI and each backend's unchanged WHOLE final-output SHA-256. Padding
differences are counted separately from semantic fields. Exactness remains a
zero-tolerance failure, including in diagnostic mode.

## Actual Frame 217 Results

Original 433945096-byte AIRSPC01 capture remains local and unchanged, SHA-256
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Six points, five stages, 30 records, 384 bytes each: 11520 readback bytes.
The captured scene has clouds disabled. Reports are in
`docs/evidence/specular-stage-20261105-*.json`.

Both restored repetitions per backend agree. Instrumentation preserves these
uninstrumented output hashes exactly:

| Backend | Output SHA-256 | Browser half-word differences |
| --- | --- | --- |
| Vulkan | 6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39 | 460 |
| DX12/DXC | e3aa17e0e1fa408d1c9c83c4029717fd84acf4053c2cc248ca5570c43e21a340 | 323 |

Neither is the browser oracle. Browser expected hash is
`32880dbe71405dc0dcee203671aba94757452d1df01205d7c33d36e71d3e4b3a`.
DX12 maximum absolute difference is 0.0009765625, no nonfinite words; Vulkan
maximum remains 0.087890625. Do not silently widen tolerance to accept either.

At worst final-output point (448,157), all semantic words match through Prepare,
Expand and local Lighting. FIRST divergence is Solar Lighting, leaf.color.xyz:
Vulkan [0.4095009863, 0.4324381948, 0.4763337374], DX12
[1.2899912596, 1.2417532206, 1.1513569355]. Crucially this leaf is a MISS:
hit.t=-1, useShaded=1, useApprox=0, status=1; no surface-hit flags. Its ray is
ro=[-3.0583510399,23.1350955963,-38.9736518860],
rd=[0.0867411643,0.2514793277,0.9639677405].
This identifies the reflected SKY path, not surface shadow/material evaluation.
Next distinguish atmosphere, stars, Sun and orbital glow in that exact closure.
Source inspection finds sin-based starHash, but no component has yet been
measured separately: this is NOT proof that star hashing causes the mismatch.

Other points (388,293), (409,220), (424,210), (540,153) already differ in Prepare
ray/origin fields. They are distinct chains. Point (0,0) differs in mixFactor;
it is NOT an established inactive control. Do not generalize one point's cause.

## Compiler Policy And Controls

The diagnostic previously used wgpu's default FXC on DX12, unlike the game.
It now reuses native gfx/instance.rs and dxc_discovery.rs directly. Actual SDK
10.0.26100.0 DXC selection completed all pipelines; game policy was already DXC.
The earlier owned FXC diagnostic was explicitly stopped at 334.02 seconds while
Solar compiled. It was not an observed crash or an observation-timeout failure.
DXC compilation observations were 66/5309/9600/31134/96 ms. Different cache and
compiler states mean this is NOT a controlled cold-start speedup claim.

Initial checkpoint execution correctly failed validation for missing COPY_SRC;
fixed only in probe mode and guarded by a resource-usage test. Negative mode
`probe-stages-omit-copy` executes all shaders but omits the first copy: actual
Vulkan rejects `Unwritten probe record`, no accepted report. A subsequent normal
probe on the latest binary recovers all 30 records and both original Vulkan
hashes. No shader omission was mistaken for a successful negative control.

Latest tests: 38 Rust passed; 11 focused Node passed; full Node 3447 total,
3392 passed, 55 skipped, zero failures (73979.7841 ms). Curie owned the pure JS
planner/decoder plus nine tests; coordinator implemented native integration,
comparison and acceptance. Review found incomplete-inventory, identity and
single-stage-ABI risks; all three were corrected before final comparison.
Cursor provider remains unavailable; no paid retry was launched.

No public deployment, FPS gain, visual repair or full-goal completion is claimed.
