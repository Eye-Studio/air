# Current RHI Solar Compiler Attribution

Status: diagnostic, no runtime shader/default change or deployment.
Full original goal remains ACTIVE; this is not a startup or FPS fix.

`tools/current-solar-compile-stage.mjs` reconstructs exact slow module
f3b7f6fa62363dc3c92e6a19c24240e2654ca1fa355d30ecbe99f7ef9039b2d3
through the current runtime source provider. All three layouts come from the
actual Pro pipeline-cache request, with scene/specular contracts independently
checked. No old AIRSPC source or guessed scratch layout. Four focused source,
layout/detachment and runner-argument tests PASS.

`tools/current-rhi-solar-compile.mjs` owns one hidden child,120s deadline and
16MiB per-stream retained log cap. It preserves default robustness/compiler
policy and enables only the supported D3D12 dump_shaders diagnostic. No GPU
dispatch/image, cache clearing, user-tab/server/security action. Its deadline
is not an OS memory quota. The historical current-solar-compile.mjs host is
unchanged and remains available to its existing callers.

## Actual Hardware And Compiler

RTX3060Ti, D3D12 driver32.0.16.2114, official webgpu0.6.2 package:

- Child24128 exit0,42.949s total; no deadline/truncation/errors/diagnostics.
- shaderModule21.268ms, compilationInfo0.269ms, pipeline41390.065ms.
- Generated HLSL118932bytes/3801lines; DXIL disassembly144811lines.
- HLSL SHA62822514d7bcbd9e929af33319ceba90511760556fc22b87a2b6c568f8f61011.
- Independent existing guarded DXC runner, same shipped compiler DLL and
  O3/IEEE/row-major/HV2021/cs_6_8 settings: child27688exit0,38.7927s.
- Whole normalized DXIL equals Dawn byte-for-byte in text, SHA
  386c1b18f2bf461edddee09ecacc502958dc9d3734ef6808706acde6e12a0ca3.

Printed pass wall Total38.2722s. Dominant distinct rows:

| Pass | Wall Seconds |
| --- | ---: |
| Jump Threading |9.1823 |
| Global Value Numbering |8.3185 |
| Inliner for always_inline functions |7.8745 |
| Global Value Numbering, separate later row |6.2843 |

Parser accepts stdout.log; stderr contains warnings, not the timing table.
The first attempted stderr parse correctly rejected missing table. Do not
relax parser or sum duplicate-name/parent-child rows into invented phases.

This reproduces substantial cost inside the same HLSL/DXC compilation path
without WebGPU translation or pipeline-state creation. It is not a precise
subtraction of Dawn phases, controlled cold-cache ratio, proof of which source
function causes cost, or evidence that GPU rendering is fast. In particular,
144811disassembly lines are not a GPU instruction count.

## Evidence And Next

Raw dump/HLSL/DXC object/provenance/owned-process reports retained in
`docs/evidence/current-rhi-solar-compile-20261112.zip`, SHA
299e44107c61134a24aec1c87f2efb4457c7686894b5bb25608e2198d05011cc.
Both jobs terminal; no owned GPU/compiler process remains.

Reproduce exact dump with absolute Dawn/output paths:
`node tools/current-rhi-solar-compile.mjs ABS_DAWN_INDEX_JS ABS_NEW_OUTPUT`.
Then existing extract-dawn-hlsl, measure-dxc-source.ps1 -TimeReport,
analyze-dxc-time-report and compareDawnDxil tools. Do not repeat unchanged.

Next inspect structural growth in this exact generated graph and its current
relief closure, not old v3 captures. Prior parent-call fusion, sky gather,
six/seven-stage/cooperative and loop-spelling candidates remain rejected.
Any materially different candidate must preserve full source transport/quality
and pass aggregate compilation plus producer-inclusive GPU cost before release.
