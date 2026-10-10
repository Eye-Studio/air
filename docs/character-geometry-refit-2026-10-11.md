# GPU Geometry To Full Posed Shadow BVH

Selected perf-web-release checkout, parent cf9166ac. Optional GPU consumer,
NOT game-loop/default enable or public deployment. Original full goal ACTIVE.

## Source And Contracts

- rhi/character-geometry-pass.mjs validateRefit/prepareRefit authenticates
  same device/encoder/live private publication and full vertex/index counts.
  Returns actual refit20N/admission buffers; copies GPU support final model64B
  to offset0 of EVERY96B refit uniform AFTER host writes. No CPU pose/model read.
  Partial copy failure closes geometry owner; discard encoder, abort producers.
- rhi/character-shadow-refit-pass.mjs accepts optional gpuGeometryPass and
  gpuGeometrySource; encode input gpuGeometry selects it. CPU default retained.
  GPU mode allocates no pose staging buffer and uploads no dynamic posed vertices.
  Static full topology/metadata and per-dispatch count/epoch uniforms remain.
  Owned plan/output bounds validated before claims via
  engine/character/shadow-gpu-plan.mjs validateCharacterShadowGpuOutput.
- shaders/webgpu/character-shadow-refit.js derives .gpuGeometrySource from
  unchanged .source; shared transform/leaf/bottom-up BVH mathematics, not proxies.
  CPU runtime WGSL digest0a67c679ea4dc0022eab73b7385939c0c6ef68b4b498fe2147b93233608b530d
  verified against cf9166ac. Test uses digest so shallow checkouts need no old Git.
- GPU variant binding6 RO geometry admission adds sixth storage buffer.
  Uniform phase.z=current pose epoch, phase.w=1. Checks exact epoch/status/
  invalid/processed vertex count; epoch1..0xffffff, vertex1..131072, length>=4.
- GPU status20B words:0 pending/final rejection;1 transformed count;
  2 leaf count;3 reduced internal count;4 in-flight error latch.
  Host reseeds [1,0,0,0,1] every encode. Reset keeps final rejection1,
  initializes counts and error from geometry guard. Three stages count each
  completed invocation; added shadowRefitFinalize admits ONLY exact counts
  vertices/triangles/nodes-triangles AND geometry guard AND error0.
  Omitted/partial work never admits stale outputs. CPU scalar4B path unchanged.
- reduceStatus passes word0 into the existing renderer scalar admission reducer.
  Host afterSubmit is only immediately after actual queue.submit; not GPU success,
  PRESENTED history or permission to release pose pins before other consumers.
  Hold current pose/geometry through ALL consumers; do not submit aborted work.
- Geometry and refit plan must originate from the same full source mesh.
  Count agreement does not prove cross-asset index provenance. Game integration
  owns that common mesh identity; no arbitrary caller-created resource adoption.

## Actual Browser Evidence

qa/character-geometry-refit.html/.mjs, SAME IAB2/tab19, source4190,
nvidia/ampere. Actual JS RHI skin -> support -> geometry -> refit -> existing
FRAME_BUFFER_ADMISSION_WGSL -> actual shared characterBvhQuery/intersectTriangle,
ONE current encoder. No CPU posed upload into GPU chain; oracle CPU packet is
independently uploaded to a separate QA-only comparison buffer. No ray proxy.

Full65,691 vertices,94,800 triangles,189,599 nodes.128x128 floor probe, two
point emitters. Query functions extracted unchanged from ray-character.js.
Both queries executed on GPU for GPU-refitted and independent CPU-refitted packet.
Readback AFTER submit is diagnostic only, not a game-frame dependency.

| Pose | Shadow pixels emitter0/1 | Distinct mask pixels | GPU/CPU mismatches |
| --- | --- | --- | --- |
| idle | 523 / 1219 | 1688 | 0 |
| running | 608 / 950 | 1552 | 0 |
| jumping | 731 / 1132 | 1855 | 0 |
| recovery idle | 523 / 1219 | 1688 | 0 |

Full packet maximum error7.152557e-7; exact silhouette masks at tested rays.
Prefix/suffix sentinels intact. Missing pack, geometry finalize, support finalize,
AND each refit reset/transform/leaves/reduce/finalize: all8 reject frame and
prevent ANY ray use of stale packet. Recovery restores actual prior masks.
12cases PASS, run-local GPUerrors[], geometry owned/live/pending/static0.
Screenshots inspected: two differently directed mesh projections match CPU.
Diagnostic hard point-light masks are NOT scene finite-emitter penumbra,
analytic integration, photometric lighting or ordinary-game acceptance.

Cursor refit-geometry-shader-20261011-9b64e31e COMPLETED76.674s,exit0,two allowed
files,no violations. Coordinator reviewed, added complete stage admission and
removed test old-Git dependency. No paid retry/new browser tab/live worker.
Host1094PASS/3GPUskip/0FAIL. Build app711e964ff8/character1eb6d21f19 PASS;
Pro assembly only PASS. No NEW variant native Naga/Vulkan/Metal/M4 execution.

## Reproduction And Open Gates

Use authored fixtures from docs/character-geometry-browser-2026-10-11.md and
node tools/static-server.mjs . 4190 127.0.0.1; existing tab opens
/qa/character-geometry-refit.html, press Run full BVH checks. Loopback HTTP is
local WebGPU diagnostic context, not public/LAN HTTPS.

Next reflection ray prefix/full coherent model-derived anchors, GPU lighting/
headlamp plus CPU exposure/lens visibility and PRESENTED previous model graph.
Then ordinary game all-eye/scene/transition/loss and matched RTX/M4 timestamps
before default enable/promotion. Refit's retained legacy per-plan/output/base
cache lacks bounded eviction; GPU counter contention/cost is unmeasured.
No FPS savings measured here; no lower-quality silhouette or disabled effect.
Built bundle is not loaded game proof; current tab remains the accepted QA.
