# Local Light Compile Closure

Read-only inspection by Popper, independently checked against retained full-RHI
pipeline descriptors and source snapshots. Source checkoutc458166de, delivered
runtimede51440cd; candidate uses the point-pair field elision only.

## Observed API Walls

| Pipeline | Entry/stage | Pipeline creation |
| --- | --- | --- |
| 1 | directPrepare | 23.000s |
| 3 | directLighting | 141.064s |
| 4 | directSolarVisibility | 12.603s |
| 5 | directSolarLighting | 5.205s |
| 7 | specularLocal | 153.983s |

Pipeline3 is `directLighting`, not solar visibility. Its shader module creation
took16.08ms. The delay is observed inside createComputePipelineAsync; this is
not an isolated compiler-phase or cold-cache measurement. Source assembly and
WGSL diagnostic retrieval do not explain that wall time. Archive46843cac,
`point-pair-pipelines.json` and exact WGSL retain the actual observations.

## Closure And Next Candidate

Shared assembly follows `shaders/webgpu/ray-pass-manifest.js`,
`ray-direct-transport-builder.js`, `ray-lighting-stage-builder.js`.
The local entry calls `shadeLocalInternal(...,1.0,1.0)` and retains runtime
hard/sampled/analytic method branches. `ray-shadow-local.js` keeps hard query,
four-sample and analytic sphere/box/character/terrain closures. In
`ray-line-lights.js`, three sampled calls, a closest-point call and five explicit
analytic character visibility calls reach BVH/terrain code.

Textual callsite expansion (not loop iterations) from directMain identifies
7terrain-distance and24BVH-query paths. This is not a measured compiler copy
count; inlining/unrolling amplification remains an inference. Removing680dead
source bytes or adding another dispatch split is not a demonstrated cure.

Next bounded structural candidate: one occlusion callsite in a mode-dependent
counted loop per emitter, preserving every sample position/count, threshold,
primitive test order and accumulation order, including exact2.5 boundary
semantics. Share source across browser/native; no quality/cap changes. Require
source/sample equivalence first, then actual changed-source pipeline creation,
image and complete-frame cost gates. Constant loops may still be unrolled, so
callsite reduction alone must not be reported as a compilation improvement.

No shader changes or GPU rerun were made for this diagnosis. Candidate OFF.
