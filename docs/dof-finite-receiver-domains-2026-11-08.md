# Finite Optical Receiver Domains

## Shared CPU Contract

`engine/render/optical-scene-support.mjs` now supplies an owned `bounds` AABB
with each receiving plane. It encloses the finite authored face, not the
infinite plane. Exact coplanar duplicates merge their domain AABBs, including
disconnected faces; keeping only the first face would under-invalidate shadows.
The box's normalized row basis is inverted with its dual vectors so slightly
skew but accepted packed F32 bases do not shrink the domains. Whole-box
clearance uses the same dual basis, with outward binary64 slack. A regression
covers the previous raw-axis clearance overestimate for a 4e-7 skew.

`engine/render/optical-reactive-plan.mjs` accepts optional `bounds` per plane:

- Without bounds the original conservative crossing/height-overlap FULL
  behavior stays intact. Malformed bounds reject rather than silently disappear.
- With bounds, unresolved shadow support is the projected finite domain,
  including near-plane clipping and the existing physical-aperture expansion.
  Repeated unresolved pairs project each receiving domain only once.
- Regular projected shadow envelopes intersect the receiving domain before
  camera projection. Shadows on unrelated points of the infinite plane no
  longer enlarge the region.
- `engine/render/optical-shadow-domain.mjs` can prove a caster outside the
  convex hull of the emitter and finite receiving domain. It tests axes first,
  then lazily tests at most 48 corner-pair directions in XY/XZ/YZ projections.
  Every candidate uses padded actual interval supports, not an assumed exact
  hull normal. It is sufficient exclusion, not a complete hull solver.

All coordinates must share the current origin and domains MUST enclose all
receiving points represented by their plane. These are binary64 CPU geometry
contracts, NOT portable WGSL floating-point intersection certificates. No
shader, radiance, aperture, sample-count or scene-feature toggle changed.
Unknown support/work limits still retain their conservative fallbacks.

## Actual Checks

Seven helper tests include 25,600 independent emitter-to-domain segment points,
contact/degeneracy, translated geometry, overflow/underflow, and early axis exit.
Integrated planner tests retain legacy FULL and verify finite receiving areas
under crossing lights/height overlap with 4,000 independent aperture projections.
Producer tests verify copied coplanar unions, rotated/skew bases and clearance.

The authored Lab fixture uses its actual eight boxes/two finite line lights,
production support snapshot and a representative current/previous actor AABB.
The former crossing-plane FULL is absent, while 320 actual current/prior
light-through-actor-to-FINITE-face witnesses remain covered under independent
spherical-focus lens projections. At 512x320, aperture diameter .3m, focus4m,
the conservative dirty mask is **2480/2560 tiles**. This is nearly full-screen
and explicitly NOT a performance or moving-image-quality success. Do not shrink
the aperture or relabel this as a useful sparse-frame budget.

Two serialized hidden D3D12 requalification jobs completed with the existing
6GiB Job Object/120s wall/4GiB free-memory/256MiB artifact guards:

- `optical-receiver-domain-live-20261108`: 74 fresh pose/sphere/camera/focus
  frames retain all 105 readbacks and 74 actual sample hashes exactly. A receipt
  test independently compares raw payloads, not only reported equality counters.
- `optical-receiver-domain-game-20261108`: 64 static 512x320 controller/view/
  presentation frames retain every image, shader and pixel readback exactly;
  63/66 artifacts share prior immutable bytes. Changed artifacts are report and
  executed support/planner source. Input/graph ownership returns to zero.

The successors pin the current dependency sources. Historical archives remain
immutable; old-source migration is explicit and exact. Both fixtures are still
controlled POINT-lit executions, NOT the new finite two-line moving Lab case.
Their GPU results establish regression safety only for the exercised inputs.

The complete Node suite passes 5,082 tests with 38 skips and no failures.
Shared production shader assembly is unchanged and passes. No native source or
WGSL changed; native runtime parity remains unverified for the opt-in path.
Production web build passed in 206.1s (`app.8cde4f0745.js`,
`character.09b985647a.js`). The localhost HTTPS page and both served bundles
match disk hashes exactly through the existing server PID5772/port4173.
No new browser window, terminal window or server was launched. This is local
delivery evidence, not actual browser shader/image/frame-time acceptance.

## Open Acceptance

Next capture the real two-line moving Lab on GPU with its full posed astronaut
and actual generated packet, then inspect image and GPU frame time. Tighten
over-conservative footprint/demand without dropping real shadow/aperture support;
the .3m stress mask above is a concrete remaining cost limit. Accumulation on
moving receivers, all three DOF method semantics, ordinary browser image/FPS,
Earth/water/atmosphere/indirect and native/XR remain unaccepted. Browser Use is
unavailable; no browser screenshot, console or FPS claim. No default/public
promotion. Preserve every gate in `docs/platform-parity-goal.md`.
