# Boundary-Locked Terrain LOD Meshes

Successor to `geometry-lod-foundation-2026-11-05.md`. Implements the CPU mesh
and positional-certificate part of mixed-LOD seams. Not active game/native/GPU
rendering, a current Earth FPS fix, collision replacement or general frame seam
solution. No default or production change.

## Implementation

`engine/terrain/boundary-locked-lod.mjs` exports
`createBoundaryLockedGridLods({cells,spacing,heights})`, with the same validated
dyadic local F32 source grid as the regular producer. It keeps one owned finest
height payload; metadata is frozen. Every `copyMesh(id)` returns fresh compact
Float64 positions, Uint32 indices and unique original source-vertex IDs.

All outer edges preserve every original fine-grid segment at every level.
Interior coarse cells keep two canonical triangles. Outer-ring cells build a
clockwise XZ polygon with fine points on each global boundary side and coarse
corners on inner shared edges. An exact source-grid midpoint fans that polygon
with upward winding. All four sides are handled independently, including a
whole-patch coarse cell; corners are emitted once. Stride1 remains canonical,
including the one-cell case. No skirts hide gaps or change ground coverage.

The indexed topology is explicitly `outer-boundary-locked-acb-bcd-fan`. It MUST
NOT be passed as an ordinary runtime patch or coarse height packet: current
CPU/Jolt/DDA consumers require exactly two canonical triangles per grid cell.

## Positional Bound

For each stitched cell, subtract one affine plane through its a,b,c corners,
using normalized dyadic coordinates. Scan residual extrema over ALL source
vertices in that cell. Original fine-triangle and fan residuals both lie in
the same interval by barycentric convexity; their vertical separation on the
ideal grid cannot exceed its range. This bounds both directed Hausdorff
distances. Interior cells retain the regular producer bound. Each level uses
the maximum of its own bounds and the previous stitched level's certificate.

Plane/residual/range arithmetic receives128eps(M+1), with source heights bounded
and normalized coordinates. Emitted F64 XZ rounding receives128eps(span+1),
added to both positional error and the source sphere. This covers combined
fine/coarse position perturbations under barycentric correspondence. It is NOT
a same-emitted-XZ vertical-error guarantee for arbitrarily steep geometry, a
normal/lighting bound or a relaxed GPU intersection/quantization certificate.

## Seam Boundary

Matching finest edge coordinates, heights, subdivision, placement, datum and
reference frame imply identical boundary polylines even for arbitrarily
different adjacent LODs. This does NOT repair mismatched source resolutions,
stale field generations, different tangent frames or separately rounded GPU
transforms. The renderer still needs shared boundary ownership/packing and a
GPU seam acceptance gate. Full collision support remains independent.

## Retained Real Grid

Uses the same retained frame217256cell/4m F32 grid as the foundation, with its
height SHA verified before cooking. New report:
`docs/evidence/boundary-locked-lod-frame217-20261105.json`. It retains all mesh
counts, positional bounds, returned bytes and position/index/source-ID hashes.
Source hash binds the exact producer. All meshes reproduce from the prior
241594-byte compressed grid, not the433MBoriginal frame capture.

| Stride | Triangles | Vertices | Position bound, m | Returned bytes |
| --- | ---: | ---: | ---: | ---: |
| 1 | 131072 | 66049 | 0 | 3422236 |
| 2 | 34296 | 17661 | 0.117652 | 906060 |
| 4 | 9464 | 5245 | 0.242611 | 260428 |
| 16 | 1592 | 1309 | 0.964202 | 55756 |
| 256 | 1024 | 1025 | 2.251720 | 40988 |

The coarsest mesh deliberately has1024triangles, not the unstitched2triangle
plane. Preparation30.524ms is one host CPU observation, not an FPS gain or
per-frame cost. Cook once per owned source generation; do not rebuild per frame.
At maximum512cells, returned finest arrays are about13MiB, peak typed arrays
about22.1MiB including compacting copies/lookup/source, excluding runtime overhead.
Do not infer a multi-patch residency budget from a one-mesh allocation.

## Verification And Next Gates

Five new tests validate positive winding, full projected area, manifold/internal
edge opposition, every original perimeter segment, all-level neighbour equality,
ownership, dense between-vertex height samples, one-cell/corner/full-patch fans,
max512grid, cancellation/non-dyadic spacing, and actual retained field topology/
source vertices. Removed-triangle and mismatched-neighbour-height controls are
detected. Positional samples support but do not replace the geometric proof.

Independent Codex source/math review found no actionable defect, while retaining
the indexed-vs-regular, source/frame, rounding and memory limitations. Extra
max/adversarial/real-grid tests were added after its snapshot; coordinator ran
them. Full Node3553PASS55skip0fail/59.431s; handle6382terminal, reviewer closed.

Run `node --test tests/boundary-locked-lod.test.mjs` (five tests), or include the
two foundation suites (17 focused tests total). No application/native build,
shader compilation, browser restart, GPU dispatch or visual/FPS acceptance.
No extra app/server/window/security change; previous browser-policy stop was
not bypassed. Full goal, primary Earth FPS and NVIDIA startup remain open.

Next is explicit indexed-GPU terrain consumption and depth/coverage/normal/
material/nearest-hit/shadow/reflection/stereo acceptance with the actual packed
geometry. Preserve the original collision source and global/local ownership.
Do not change the existing DDA adapter's topology contract or repeat its closed
BVH replacement merely because these meshes now exist.
