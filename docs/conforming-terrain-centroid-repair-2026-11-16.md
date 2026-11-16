# One-Shot Interior Repair: Finite Stencils Pass

ONE actual attempt projected the interior centroid of failed face1492 onto the
original pinned source. The shared radial solver required2calls with tolerance
1e-4 and original height-update order. One vertex and two faces were added:
4664->4666triangles,2397->2398vertices. All original vertex coordinates and edge
incidences remain unchanged. Child normals must align with parent and original
tile-up; smooth normals are recomputed. No skirts or boundary movement.

All4666faces then received the original13training+3holdout stencils with newly
computed view limits. ZERO failures, all samples evaluated, no relaxed .8
training threshold. Generation ledger:64317preparation +74624failedcensus
+2solve +74656newcensus =213599<=250000. One attempt only; no retry/recursion.

The failed census is pinned to old geometry/source/frame/view and retained in
the new receipt. All old checks remain invalidated; new passes are finite F64
samples only, NOT continuous error, first-root, source generation, physics,
WGSL agreement, GPU images or FPS acceptance. No runtime activation/deployment.

Shared extraction: engine/world/packed-relief-radial-solve.mjs and the existing
tile sampler preserve the pre-change coordinate/statistics fingerprint.
Repair: tools/conforming-terrain-centroid-repair.mjs; shared field validator
retains separate failed-census/solve debit receipts. Seven new synthetic tests,
independent extraction and retained repair evidence tests pass.

Evidence: docs/evidence/conforming-terrain-centroid-repair-20261116.json.
Do NOT rerun source solving/census/preparation. The receipt retains the solved
new point and exact geometry hash; next restore geometry from those saved bytes
with zero queries, then perform actual RHI/GPU checks.
