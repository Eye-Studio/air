# Static Topology And Per-Emitter Candidate Experiment

## Disposition

NOT an accepted shadow accelerator. Do not wire this candidate list directly
into per-receiver lighting or enable the dormant full-mesh solver. The active
five-ray line policy and visible lobes remain unchanged. This experiment tests
a different ordering from historical flat-edge/floor-bin work: own static
topology once, classify faces once per emitter, then form candidate metadata.
It does not repeat those rejected GPU scans or claim scene/FPS improvement.

## Source And Invariants

- `engine/character/shadow-edge-topology.mjs`: exact bind-position welding,
  original-vertex representatives, all original triangles, directed manifold
  edge adjacency and face IDs. No epsilon weld, no UV mutation, no mesh proxy.
  Private WeakMap ownership and cloned public snapshots prevent forged/mutated
  views from changing validation. Open, nonmanifold, flipped or degenerate bind
  meshes are unsupported, not silently patched. Limits131072faces/262144vertices.
- Bind-coincident vertices can separate under different skin influences. Every
  original posed vertex is compared with its representative before classification;
  divergence/nonfinite/shared/wrong-size inputs fail closed. Static adjacency is
  not evidence that arbitrary animation keeps a watertight surface.
- `engine/character/line-silhouette-candidates.mjs`: double-precision orient3d
  first filter, based on [Shewchuk's public-domain predicates](https://www.cs.cmu.edu/~quake/robust.html).
  Uses error coefficient (7+56epsilon)*epsilon; uncertain signs retain work.
  An edge is rejected only if both adjacent faces have the SAME STRICT side at
  BOTH emitter endpoints. Plane evaluation is affine across the emitter segment.
  Results are prospective silhouette candidates, not visibility fractions.
- Empty edge lists still require a receiver seed/classification. Emitter/mesh
  intersections can change visibility without a silhouette crossing, so potential
  boundary faces are retained separately. Exact-coordinate segment/triangle AABB
  separation removes impossible contacts; touching bounds remain candidates.
  Consumer must still test actual finite triangles and finite ray depth.
- Classifier owns reusable sign/index scratch; returned arrays are independent
  snapshots. No resources, shaders, scene flags or active render passes changed.
  There is no native/GPU adapter or asynchronous pose-admission contract yet.

## Evidence

```text
node --test tests/character-shadow-edge-topology.test.mjs tests/character-emitter-candidates.test.mjs
node tools/benchmark-character-emitter-candidates.mjs
```

17 focused tests PASS/0skip. Predicate filter checked against exact BigInt
orientation of f32 dyadics:2400 seeded cases,600 mixed-exponent cases and targeted
near-coplanar nonzero determinants. Uncertain cases must not guess a sign.
Independent finite Moller-Trumbore tests retain actual seeded silhouette
transitions and emitter/triangle contacts. Endpoint-only negative classification
misses real transitions. Also tests ownership, corruption, unsupported geometry,
divergent skin seams, signed zero, adjacent floats and absent SharedArrayBuffer.

Actual full FBX preparation/skinning, idle.37/running.2/jumping.4. All94800
triangles retained;65691vertices/47402welded representatives/142200edges. Bind
defect counts allzero; every posed weld is exactly coincident in these3samples.
This does not certify every possible pose/blend. No assets were recooked.

Final CPU-only report `.air-agents/character-emitter-candidates-20261019-r4.log`:
one-time topology82.99ms. Lamps placed relative to each actual pose's bounds,
which are recorded along with explicit f32 endpoints. One warmup/five measured
classifications per pose/lamp. Medians in milliseconds:

| Pose | Point-control edges / CPU | 6m overhead-line edges / CPU | Near-floor line edges / CPU |
| --- | --- | --- | --- |
| Idle |10950 /3.07|100867 /3.88|109151 /4.14|
| Running |8707 /2.62|90644 /3.48|113380 /3.90|
| Jumping |6410 /2.68|72437 /3.35|108592 /3.80|

Line-through-body stress leaves133592..134592edges plus4..6boundary faces.
Regular overhead/near-floor fixtures have0boundary-face candidates after the
finite AABB gate. CPU timings include validation/copying and are not GPU costs,
ordinary frame times, matched historical speedups or M4 measurements. Initial
r1/r2 world-fixed lamp reports are superseded by explicit pose-relative r4 setup.

## Decision

Long-emitter lists remain51..95percent of all edges. A global per-emitter filter
alone cannot justify a fast full-frame query; uploading it and scanning the list
per pixel would repeat the known failed approach. Keep static topology/pose
validation as reusable groundwork, but reject this as the runtime acceleration.
Next design must reduce receiver-query work as well, and preserve finite-depth,
occlusion seed, emitter contacts, interval union and numerical failure states.
No native/browser visual fix, GPU speedup, full-line/finite-area acceptance or
website deployment is claimed. Independent scoped review found no correctness
finding; requested adversarial predicate tests were added and the final delta
rechecked. Clean checkpoint:1117Node tests/1116PASS/0FAIL/1existingGPUskip.
