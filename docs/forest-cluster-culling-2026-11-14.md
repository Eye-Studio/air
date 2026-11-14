# Forest Cluster Frustum Culling Candidate

`engine/render/mesh-clusters.mjs` builds local indexed AABBs in bounded contiguous
groups, automatically increasing group size to keep at most256clusters. It does
not remove or simplify triangles. Bounds cover actual uploaded F32 positions.
The selector transforms eight corners by the same column-major model and
viewProjection used by `rigid-pro-surface.mjs`, using WebGPU clip inequalities.
Touching or numerically uncertain boxes remain visible. Arithmetic that could
overflow F32 also retains the box even if CPU F64 evaluation remains finite.

`engine/render/static-world-layer.mjs` optionally snapshots one cluster list per
mesh and selects independent ranges for each view. F64 anchor/render-origin and
camera subtraction precedes F32 conversion. Absent clusters preserve full draws.
`env/browser/forest-world.mjs` attaches clusters to the combined forest mesh,
not ground. The original full mesh still supplies static Sun shadow preparation,
so offscreen trees remain casters. No fog-distance disappearance is introduced.

This branch activates the forest selection path, but it is NOT production
accepted or deployed. It is flat frustum culling, not hierarchical LOD,
occlusion, instancing or meshoptimizer integration. Contiguous source ordering
limits spatial tightness; draw-call overhead versus removed GPU work is unmeasured.
Native parity, actual per-eye GPU images and ordinary forest FPS remain OPEN.

42focused CPU/mock/source tests pass across cluster construction/selection,
static world/sky, forest scene/runtime, range submission and host depth clearing.
The actual79632triangle forest is tested for full index coverage, reduced selected
count in a perspective view, and retention of every triangle having a vertex
inside that frustum. This is not a universal raster-coverage or GPU proof.
Reproduce with the seven test files named in the November14 coordinator command:
`forest-scene`, `mesh-clusters`, `static-world-clusters`, `forest-runtime`,
`static-world-sky-boundary`, `forest-grass-host`, `rigid-pro-index-ranges`
under `tests/`, with `.test.mjs` suffix.

Independent review found an asynchronous ownership gap: building bounds from
caller-owned arrays after upload could describe different geometry. Forest host
now clones geometry and builds clusters before its first await, then uploads
that same snapshot. `tests/forest-cluster-upload.test.mjs` mutates source vertices,
indices and bounds during asynchronous upload and retains the original uploaded
geometry and selected range. It adds the eighth focused test file above.

Current ordinary browser remains on Rocket4196 compiling point-pair terrain;
do not run offscreen GPU work concurrently or reset it to test forest unnoticed.
