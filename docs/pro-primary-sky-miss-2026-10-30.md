# Pro Primary Sky Ray Ownership

## Method And Source

`shaders/webgpu/ray-sky.js` derives `getPrimarySkyColorFromProMiss` from the
canonical sky radiance body. Above radius one it consumes a certified primary
MISS instead of tracing the planet again from a different, outward-biased
origin. Small bodies retain the guarded legacy intersection query; radiance
is evaluated once, without a nested full legacy sky call.

`ray-direct-transport-builder.js` calls the helper only from full/compact Pro
Direct primary MISS branches. Trace and Direct reconstruct the same per-eye
coverage UV and zero-lens-offset camera ray. Positive body roots above radius
one are promoted by scene trace, so MISS certifies no positive body hit for
this exact ray and coherent finite scene data. This deliberately corrects the
old biased primary-ray contract; it is not an equivalence proof for a ray
displaced by two metres.

`ray-pass-manifest.js` emits the helper only in Direct. Other standalone passes
and transport graphs retain exact ON/OFF source identity. Generic, secondary,
lens, monolithic and deferred/cooperative sky ownership is unchanged. No
terrain, photographs, sample counts, bindings, ABI strides or quality knobs
are removed or reduced.

Browser RHI defaults to the helper for world geometry with scalar atmosphere;
local profiled precision QA can explicitly override with proPrimarySkyMiss=0/1.
Native assembly enables the same shared factory only in world Direct graph
profiles; Lab and other native outputs remain byte-identical.

## Reproduction And Evidence

`tests/pro-primary-sky-ray.test.mjs` pins unchanged legacy source, exact derived
math, radius guard, actual trace/prepare camera expressions, MISS ownership,
non-Direct source identity and selected real-module Naga validation (set
AIR_WGSL_VALIDATOR). `tests/native-primary-sky-admission.test.mjs` runs the real
native assembler with enabled/disabled admission and compares generated files.

Local fixed planet-shadows QA, framePerf=1, gpuPassPerf=1, gpuStagePerf=direct,
gpuBurst=1, gpuBurstStart=manual: SAME 81a4613f artifact OFF38.240256 ms versus
ON26.017792 ms whole-GPU median; DirectPrepare13.172736 versus0.917504 ms.
Each frozen run submitted240 frames and retained120 untruncated timestamp
samples. 2,041,200 RGB components in unobstructed image ROI agree exactly;
console errors empty. Source42706f6b with the non-duplicating small-body guard
measured26.738688 ms wholeGPU and0.983040 ms DirectPrepare. Detailed point,
fine/global relief, photographs, shadows, atmosphere and required reflections
remained enabled, but the user-facing specular-reflections checkbox was later
found OFF in these first runs. Glass transmission was active; do not call this
an all-reflections benchmark. A separate reflections-ON gate is required.
The subsequent42706f6b reflections-ON run measured68.288512 ms wholeGPU,
including32.473088 ms specular transport; DirectPrepare remained1.114112 ms.
This exposes a separate large reflection cost, not a complete performance fix.
Evidence in the coordinator checkout is under
docs/evidence/planet-regression-isolation-2026-10-30.

## Limits

These are bounded submitted GPU times, NOT foreground FPS, a Mac benchmark,
native runtime acceptance or whole-goal completion. First helper variant took
101.099 s to compile DirectPrepare; guarded-query successor49.349 s versus
about39 s legacy. Persistent browser binary caching and short cold compilation
are NOT solved. Ordinary scene, native gameplay and exact public delivery must
be verified separately before claiming those outcomes. Remaining atmosphere,
terrain trace, CPU character and data completeness costs remain open.
