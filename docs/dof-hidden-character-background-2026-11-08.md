# Character-Excluded Optical Background

## Scope

The supplied Earth screenshot shows separated translated sphere silhouettes,
not a continuous defocus footprint. The ordinary sparse HDR gathers remain
unaccepted. This checkpoint supplies real hidden background for a restricted
near-character case; it does not fix the screenshot, arbitrary sphere overlap,
full layered DOF composition, ordinary browser/native rendering or frame rate.

## Implementation

- `shaders/webgpu/character-background-primary.mjs` wraps a scoped full-BVH
  shader context. Only the selected camera-primary visibility getter changes;
  all Direct/Specular/Glossy shader files remain byte-identical. Character
  shadows and reflections remain in secondary transport.
- `engine/render/character-background-plan.mjs` requires the full posed root
  AABB, finite local coordinates and valid camera axes. All eight corners,
  outward numerical slack, lens displacement and a margin must lie strictly
  before focus. Individually normalized skewed lens axes require the operator
  norm `sqrt(1 + abs(dot(right, up)))`, not just nominal aperture radius.
  Invalid inputs throw; a focus intersection rejects admission without
  shrinking the aperture. This is a CPU geometric bound, not a WGSL proof.
- `tools/dof-hidden-character-gpu.mjs` reuses the actual Lab motion host and
  full posed mesh. A GPU 8x8 demand mask selects character-containing tiles.
  Sparse-before/dense/sparse-after background outputs must match byte-exactly.
  All dispatches remain recorded; the mask skips inactive GPU workgroups.

## Reproducible Evidence

`docs/evidence/dof-hidden-character-20261108/index.json` authenticates sources,
raw images, timestamp words, reports and shared fixture references. Run
`node --test tests/character-background-*.test.mjs
tests/dof-hidden-character-evidence.test.mjs` on one line for retained checks.
The GPU producer exports `run([absoluteDawnModule, absoluteFreshOutput])`;
run it only inside the established bounded, serialized Dawn job envelope.

RTX 3060 Ti / D3D12, 512x320: actual frames 16/32/48 and frame64 with a declared
20-degree downward camera basis. These are four snapshots, not consecutive
temporal acceptance. Character pixel counts are 24983/25135/25041/11042;
demanded 8x8 tiles are 450/466/462/211 of 2560. Every character pixel reveals a
farther non-character surface; other depths remain unchanged. Sparse/dense/
sparse HDR, depth and material buffers agree exactly. No validation errors;
owned resources are zero after disposal.

Ten planner/primary tests and five independent retained-evidence tests pass.
Full Node suite: 5148 passed, 38 skipped, zero failed (111.5 seconds).
Shader assembly passes; assembly is not GPU pipeline validation. The retained
receipt rechecks all 144 timestamp intervals, masks and source pins. The
standalone canonical primary-control depth was asserted in the live producer
but was not archived separately; its independent raw recheck remains a gap.

An independent canonical primary control changes only uniform word83.
A separate negative secondary control zeros 83/87/88/98/99. Original camera
snapshots have no visible secondary-lighting difference; the downward witness
has 68698 differing RGB components while background geometry stays equal.
Visible reflected boots/shadows in that background are intentional, not
leftover primary character geometry. The first attempted GPU run correctly
failed its positive witness requirement; the witness camera is explicit.

Each cohort has 12 consecutive timed renders, first4 excluded. Eight-sample
even medians (ms), sparse-before/dense/sparse-after:

| Frame | Before | Dense | After | Sparse Drift |
| --- | ---: | ---: | ---: | ---: |
| 16 | 14.090240 | 14.024704 | 5.767168 | 59.07% |
| 32 | 2.031616 | 3.866624 | 2.031616 | 0% |
| 48 | 2.031616 | 3.866624 | 2.031616 | 0% |
| 64 downward | 1.802240 | 5.242880 | 1.703936 | 5.45% |

Intervals include copying base inputs and background transport, not compilation,
readback, final DOF or application presentation. Frame16 drift prevents a blanket
speedup claim. These measurements are not game FPS or a full DOF budget.

## Remaining Gates

The producer is not connected to the final DOF compositor. A naive character
alpha-over-background is wrong when another near object or floor occludes it.
Depth ordering, expanded defocus support, sphere/rigid overlap, distinct method
policy, ordinary motion and browser/native image/performance remain open.
No production default, public deployment or original goal acceptance changes.
