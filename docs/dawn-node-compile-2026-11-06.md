# Dawn Node Compiler Evidence

Current-source closures (Solar7955, not historicalf811):
`docs/sky-sun-call-fusion-2026-11-07.md` fails25.217->30.593s against<=0.80;
`docs/global-field-reuse-exit-2026-11-07.md` fails25.217->39.201s against<=1.10.
The second uses EXACT reused Sky-before bytes, retaining original policy/mode/
child29288. All jobs terminal/clean; neither reached after-control/image/native
cost gates. These compile-only API observations are not runtime/FPS evidence,
and successful Naga/source tests do not reopen either closed implementation.

## Scope And Method

This adds a standalone compile-only diagnostic, not another rendering backend.
`tools/dawn-capture-compile.mjs` reads the header and bounded metadata from an
AIRSPC01 capture with one file handle; it never loads the 434 MB resource payload.
It validates all five stage descriptors, hashes the exact metadata and selected
WGSL, then compiles that stage against its captured explicit bind-group layouts.
No scene buffers, draws, image comparisons or FPS measurements are performed.

The official [Dawn Node documentation](https://dawn.googlesource.com/dawn/+/refs/heads/main/src/dawn/node/README.md)
and [package source](https://github.com/dawn-gpu/node-webgpu) document the
`create`/`globals` interface. This is standalone Dawn, NOT the exact Chrome build,
its flags, browser lifecycle, cache or web-platform integration.

Installation was isolated from the game:

```powershell
npm install --ignore-scripts --no-save --prefix .air-agents/dawn-node-062 webgpu@0.6.2
powershell -NoProfile -File native/tools/measure-dawn-compile.ps1 `
  -Capture .air-agents/sky-fusion-217-20261106.airspc `
  -Backend d3d12 -Stage specularSolarLighting `
  -DawnModule .air-agents/dawn-node-062/node_modules/webgpu/index.js `
  -OutputDirectory .air-agents/FRESH-OUTPUT-NAME
```

Package scripts were not run. Root package.json/package-lock.json are unchanged.
The resolved dependency versions/integrities are retained beside raw evidence.
Node v24.14.1, webgpu 0.6.2, Windows x64. SHA-256 of shipped binaries:

- dawn.node: `75fff5db8a7541ad7a2d22c468e6f8bc3614b87c3b649c8ce712f7f5148ef338`
- dxcompiler.dll: `04cf618004bf19f789f54e8931c7f7106223bccd354b093c4ff725c748512602`
- d3dcompiler_47.dll: `289767b49dc8525bce262ea06fee4ef9fced2e131a55b25654ce871c1f0498b2`

Only `backend=d3d12` was supplied to Dawn; no unsafe toggles, cache clearing,
driver, security, performance-counter or clock changes. Hardware admission
requires explicit `isFallbackAdapter === false`. Actual adapter: RTX 3060 Ti,
Ampere, D3D12 driver 32.0.16.2114. Device requests only layout-derived limits:
8 storage buffers, 7 storage textures, 10 sampled textures, 2 uniform buffers,
1 sampler, and no optional features.

## Actual Results

All four runs terminated exit 0 with no compilation diagnostics, validation,
uncaptured or unexpected device-loss errors. Sequential order below is exact.
Pipeline intervals include everything inside createComputePipelineAsync;
they do NOT isolate Tint, DXC and driver PSO work.

| Capture / stage | Module ms | Pipeline ms | Process s | Sampled peak WS MiB |
| --- | ---: | ---: | ---: | ---: |
| Published fusion / Prepare | 3.907 | 61.242 | 0.623 | not sampled |
| Published fusion / Solar | 22.097 | 40215.235 | 52.531 | 966.848 |
| Pre-fusion wrapped control / Solar | 21.527 | 42027.823 | 54.428 | 1026.977 |
| Published fusion repeat / Solar | 21.202 | 24888.429 | 25.503 | 725.289 |

Published Solar WGSL SHA: `31c5ef501037f8d16059cd4586aaf2e2da3c90770fd9619f893aa6c794e1c3f7`.
Control SHA: `f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad`.
Metadata hashes are logged before GPU work. Full capture hashes/provenance remain
in docs/specular-sky-call-fusion-2026-11-06.md; this reader does not hash payloads.

The same published source varies from 40.215 to 24.888 seconds. Cache state and
ambient activity were not controlled; NO causal fusion speed ratio, cold-start
improvement or universal compile-time claim is accepted from this sequence.
The prior native DEBUG/DXC 27% improvement cannot be transferred to Dawn.
Useful new evidence: the actual captured Solar pipeline is still expensive
through Dawn, while module creation and the small Prepare pipeline are short.
All five stages, other GPUs/platforms and ordinary Chrome remain unmeasured.

## Guard, Verification And Limits

`native/tools/measure-dawn-compile.ps1` owns one hidden Node child, caps it at
120 s / 6 GiB working set / at least 4 GiB available physical memory, polls
at roughly one-second intervals and only kills that owned handle if needed.
Caps are sampled controls, not hard OS memory quotas. No cap was hit here;
minimum sampled free memory exceeded 17 GiB. Fresh result directory is required.
Successful result requires exit 0, matching stage/backend provenance and an
explicit hardware-only, error-free compile-only result, never an image/FPS claim.

Initial wrapper attempt failed before child creation because Get-Command found
two Node executables. It now selects the first application in PATH; the failure
report is retained rather than overwritten. Repeat report also records child PID
and selected executable. No owned diagnostic child remains.

Focused tests: `node --test tests/dawn-capture-compile.test.mjs tests/dawn-compile-watchdog.test.mjs`
passed 12/12, including actual PowerShell parsing. Reader tests cover bounded
partial reads, framing, strict layouts/storage formats and source hashes;
mock tests cover minimal limits, diagnostics, validation, pipeline rejection,
uncaptured errors and late device loss. Watchdog tests are source contracts and
parser checks, not forced memory/time-limit hardware experiments.

Raw evidence: `docs/evidence/dawn-node-compile-20261106/`.
One bounded Codex worker owned the JS adapter/tests; coordinator reviewed,
added the watchdog and ran hardware checks. Cursor breaker remains unchanged.
No renderer change or new deployment: public runtime remains d582807f.
Full original goal remains ACTIVE. Next compile improvement needs same-Dawn
controls and the existing image/GPU gates; source size or native timing alone
is insufficient. No unchanged multi-run cache sweep is warranted by these data.

## One Vulkan Backend Control

A subsequent single attempt used the same published Solar source/package and
`backend=vulkan`, without optional toggles. It terminated exit1 before adapter
creation in0.132s: Dawn's DynamicLib.Open could not load vulkan-1.dll, Windows
error87. The actual System32 DLL exists; native Vulkan has independent successful
evidence. This does not prove missing Vulkan support, a shader failure or a
broken driver. No Vulkan pipeline timing/image/FPS result exists, so this run
cannot separate Tint from D3D12 downstream compilation cost. No DLL copying,
driver/system/security changes or unchanged retries were performed. Raw terminal
logs are retained under the Vulkan subdirectory beside the D3D12 evidence.
