# Fine Parent Root-Domain Routing

## Implementation

`engine/terrain/fine-parent-trace-bounds.mjs` appends owned-caller metadata to
the canonical single-v1 fine packet. The16F32 trailer holds the global parent
bound, root-support sphere, inward longitude planes and outward latitude sine
limits. Existing height words are exact; only header15 becomes the explicit
current-trailer pointer. The ordinary producer is unchanged. The pure helper
cannot prove array ownership; eventual integration must use its actual owned
global/fine pair and validate the complete payload before GPU publication.

`shaders/webgpu/fine-parent-trace-bounds.mjs` is OFF by default and returns
byte-identical source when off. The opt-in transform extends header acceptance
for this single-v1 pointer and adds trace routing, not bindings or height/normal
changes. Outside the guarded child root domain it samples the COARSE parent
field with the parent bound and caps the step before entering child support.
Inside/near support it retains canonical fine field/bound. Point/dual sources
are explicitly excluded, not silently bypassed. Domain proof and metadata
schema are in `docs/fine-parent-domain-contract-2026-11-04.md`.

This is distinct from a blanket loop increase, smaller arbitrary scalar,
cell-minmax tree, Solar shader split or forcing LOD to reproduce false misses.
The child worst-slope no longer applies over unrelated global-parent space.

## Verification

- Nine independent CPU producer tests:529200 root-containment witnesses and
  556875 angular-distance comparisons across dateline, polar-adjacent windows,
  radius rounding/scales1e5..1e12, sign-aware F32 rounding, all unchanged words
  except pointer15, ownership limitations, legacy/default and stale-tail cases.
- Four coordinator source tests: disabled source exact; sampling/field/normals
  exact; malformed assembly shapes reject; explicit source/bound/read guards.
- Final committed-source full suite:2971tests,2933pass,38skip,0fail,
  141998.8826ms (`node --test --test-concurrency=2 tests/*.test.mjs`). The earlier
  run also had zero failures, but header authorization changed while it ran;
  this final run started AFTER the complete source checkpoint82376e8eb.
- Actual candidate BEFORE/AFTER WGSL validates with native Naga. The validator
  was built offline in16.91s. This is not native application execution/parity.
- Same existing Chrome tab/HTTPS4173:317actual GPU rays (24captured false misses,
  4historical fine witnesses,17x17view controls). All outputs and readback poison
  checked; actual canonical field checked at returned hits; errors0.
- Final candidate recovers24/24 captured misses in117--155queries rather than
  193exhausted queries; preserves all163oldhits. Total9121->6142queries (-32.66%).
  Retained-hit parameter difference<=18m, canonical root-field residual<=14.885m
  within existing distant-ray stopping tolerance plus2m readout guard.
- SAME enabled pipeline: clean legacy packet versus oversized legacy with valid
  stale metadata produces3804bit-identical output words. This closes the
  discovered stale-trailer activation risk for legacy header15=0.

Exact observed projection and failed-attempt history:
`docs/evidence/fine-parent-domain-gpu-20261104.json`. The first sphere-only
variant recovered21/24 and was rejected. Pointer3 initially failed header
admission and lost all hits; the test caught it and no result was accepted.
The final header gate is explicit; no old failure was hidden by relaxing
image/quality thresholds, reducing distance guards or raising192steps.

## Remaining Gates

This is an isolated candidate, not a public fix or an FPS measurement. The
317ray gate is one10Mm camera, not an independent nearest-root oracle or all
world angles/scales. Normal RHI validation, owned field publication, source-bank
identity/history, point-v3/paired-v4/dual-fine handling, near-support moving and
close-camera images, full-frame cost and native data ownership remain open.
Do not enable this only in a tiny diagnostic and call the engine optimized.
The old untransformed shader rejects the new nonzero v1 header15. Integration
must prepare the matching consumer FIRST and publish packet+consumer bank
atomically, with rollback/history invalidation. A producer-only rollout can
make the planet disappear; the pointer/header failure above demonstrates why.

Next integrate the root-domain contract into actual owned producer/RHI validation
and atomic consumer-bank publication. Extend point-v3/paired-v4 parent handling
only OUTSIDE their own point supports, cap both domains, and keep unsupported
dual-fine sources on the full canonical path. Never bypass an active point
field just because it lies outside the fine child's domain. Then matched
full-scene cost/image gates, not another unchanged317ray benchmark.
Reuse the saved24rays,317controls and stale-tail control; do not repeat unchanged
trials as new optimization. Public73860c6d remains the stable runtime.
