# Shared-Mesh Index Range Submission

`rhi/rigid-pro-pass.mjs` accepts optional `indexRanges` on encode. Each record is
`{firstIndex,indexCount}` in the uploaded mesh's index buffer. At most256 ranges
are admitted: safe integer, triangle-aligned, positive count, ordered,
nonoverlapping and wholly within the buffer. All records are copied and
validated before GPU writes or pass creation. An omitted list keeps the original
full-mesh draw; an empty list consumes no slot, write or pass.

All ranges share one render pass, bindings and uniform slot. There is one
drawIndexed per range, not one new mesh upload or pipeline. Geometry, shader
source, lighting and shadow caster geometry are unchanged. This is a submission
primitive, NOT a hierarchy, occlusion system, LOD generator or measured FPS gain.

`rhi/webgpu.js` forwards ranges from rigid draw packets. Empty entries are
removed before depth-copy/shadow work; the first remaining draw clears depth.
If all entries are empty, the method has its existing empty-draw-list behavior,
including no dependent grass draw. A grass-bearing scene must keep its ground
draw admitted independently of tree selection. No forest selector is activated.

18focused CPU/mock tests cover full/default, multiple ranges, shared resource
work, empty/budget behavior, malformed late records before side effects, caller
mutation, host forwarding/depth clearing, stereo/presenter and shadow admission.
No GPU pipeline execution, browser/native range parity or image acceptance is
claimed. Tests: `tests/rigid-pro-index-ranges.test.mjs`,
`tests/forest-grass-host.test.mjs`, `tests/presenter-rigid-layer.test.mjs`,
`tests/static-sun-shadow-view-admission.test.mjs`.
