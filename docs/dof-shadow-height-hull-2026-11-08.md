# Optical Shadow Height Hull

## Implementation

`engine/render/optical-reactive-plan.mjs` now rejects provably impossible
caster/light/receiver pairs before its conservative crossing-plane fallback.
`engine/render/optical-shadow-height-hull.mjs` computes outward-padded binary64
height intervals of the caster and finite emitter AABBs relative to the receiver
plane h(p)=dot(n,p)+c. Every light-to-plane segment lies inside the interval
`hull(0, emitter heights)`. Strict separation of the caster interval therefore
proves it cannot shadow that receiver from that emitter.

The helper uses a scale-aware 64-epsilon allowance and subnormal slack. It
rejects neither boundary contact nor uncertain arithmetic; malformed/nonfinite
inputs fail closed. This is a JS binary64 enclosure, NOT a portable WGSL ray
intersection certificate. It changes CPU invalidation planning, not shadow
geometry, light energy, aperture size, sample count or shader transport.

## Verification

Five helper tests cover arbitrary normalized/translated planes, both signs,
1,800 independently generated light-to-plane segment points and their reversed
plane orientations, boundary contact, large cancellation, subnormal/overflow
and malformed inputs. The integrated planner regression verifies that a low
actor does not reset history for the authored lamp underside, while actual
height overlap still takes the original conservative FULL fallback.

`tests/optical-lab-support.test.mjs` enumerates all 96 authored box-face/emitter
pairs for a representative low actor. It independently checks each positive
skip by corner heights: 40 skip, 8 crossing-unresolved, 24 height-overlap-
unresolved and 24 regular. All four lamp-underside pairs safely skip.
All eight fixture end-plane crossings remain unresolved. The test exhibits
actual light-to-INFINITE-plane segments through the actor whose receiver
points lie outside the finite fixture faces. This is why simply removing
the remaining FULL guard would be incorrect under the current plane contract.

Two serialized hidden D3D12 executions completed with 6 GiB Job Object,
120-second wall, 4 GiB free-memory and 256 MiB artifact caps:

- `optical-height-hull-live-20261108`: 74 fresh physical frames with pose,
  sphere, camera and optics changes. All 105 readbacks and 74 sample hashes
  remain byte-exact against the authenticated original live graph. Zero GPU
  errors; managed input ownership returns to zero. 170/172 archive artifacts
  share existing immutable bytes. This fixture does not exercise Lab crossings.
- `optical-height-hull-game-20261108`: controller -> shared optical view ->
  presentation, 64 static 512x320 frames. 64/66 artifacts are byte-identical to
  the preceding game capture, including every shader/image/readback. Zero GPU
  errors. The current helper and planner are source-pinned in both successors.

Historical archives stay immutable. The strict source-requalification helper
now authenticates the new live receipt, including its new imported helper.
The game receipt test uses the newly executed game archive, not a source-pin
waiver. These executions prove no regression for their actual fixtures;
neither proves ordinary browser image quality, whole-frame FPS or native parity.

The full Node suite passes 5,070 tests, with 38 skips and no failures.
Final independent receipt test also passes: it authenticates every successor
artifact, compares the 105 raw readbacks itself, reconstructs all 74 actual
sample hashes from stored pixel payloads and authenticates every current source
snapshot. It does not merely trust the report's equality counters. Independent
review found this receipt gap; the extra test closes it.
Shared production shader assembly passes unchanged. This milestone changes
only JS invalidation planning; no native render integration or native runtime
acceptance is claimed.
Web build passed in 208.9 seconds: `app.d31a8d2410.js` and
`character.814fc4351c.js`. Trusted localhost HTTPS serves the matching page and
both bundles with exact disk SHA-256 equality through the existing port-4173
server (PID 5772 at verification). HTTP/bundle checks are not browser image,
console or frame-time acceptance. No browser/terminal window was opened.

## Remaining Work

Successor implementation: `dof-finite-receiver-domains-2026-11-08.md` adds finite
domains and removes the representative Lab's crossing-plane FULL on CPU while
retaining real witnesses. The new stress mask is still nearly full-screen;
whole moving-Lab GPU quality/performance acceptance remains open.

Whole moving-Lab support still reaches FULL due to the unresolved pairs above.
The next correction requires bounded FINITE receiving faces (including the
union of coplanar authored faces), not pretending every face is an infinite
receiving plane. Derive conservative light-to-face support and qualify actual
moving meshes, receivers and image accumulation. Preserve failure fallbacks.
The user's Earth/water bokeh screenshot and all three method-quality gates
remain OPEN. No ordinary/default activation or production deployment here.
All original `docs/platform-parity-goal.md` gates remain required.
