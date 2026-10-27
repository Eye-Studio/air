# Planetary Point Height Field

This is the shared field/precision milestone, NOT an enabled GLO-30 planetary
renderer or native-parity release. Original goal gates remain active.

## Implementation

- `engine/terrain/point-height-field.mjs`: owned float32-LE point data, strict
  EPSG4326/EGM2008/metre contract, independent X/Y posting, real coverage,
  bilinear samples with no half-pixel shift, smooth product edge weight,
  recomputed elevation/adjacent-delta bounds. No fabricated missing heights.
- `tools/prepare-copernicus-window.mjs` now decodes prepared bytes through that
  shared contract for bounds; immutable output identity/recipe is unchanged.
- `shaders/webgpu/point-height-field.mjs`: small binding-free WGSL coordinate
  and bilinear/weight functions. These are tested kernels, not yet registered
  in the ordinary scene shader assembly. No production pass/binding changed.
- `tests/point-height-field-gpu.html` and `tools/stage-point-field-qa.mjs`:
  bounded actual GPU compile/dispatch/readback in the existing trusted4173
  service. No extra server, continuous render loop, or production asset pack.

## Frame Contract

Frame128B/32float/8vec4, ordered anchor(radius), east(width), north(height),
up(blendCells), grid(centerU/centerV/inverse postings in radians), projection
(sinLatitude/cosLatitude/minimum/maximum), gradient(dx/dy/0/0), contract(1/3855/0/0).
Air sphere axes +Y north/+Z Greenwich/+X90E, NOT implicit WGS84 ellipsoid.
Build anchor as `(bodyCenter-renderOrigin)+radius*up` in f64 before converting
to f32. Regenerate frame when the render origin changes; never upload absolute
astronomical positions or subtract absolute f32 latitude/longitude.

Given east x, north y and z=radius+localUp, use h=cos(phi)*z-sin(phi)*y,
dH=x*x/(sqrt(h*h+x*x)+h), deltaLon=atan2(x,h),
deltaLat=atan2(y-sin(phi)*dH,z+cos(phi)*dH). The rationalized meridian correction
preserves small angular offsets. Local fields currently require <=5degree
spans, latitude entirely within[-85,85], dimensions3..1025, positive longitude
and negative latitude postings. Polar fine topology remains open; keep the
real global parent there. Outside coverage has zero detail weight, not zero
planet height. The frame is not a replacement for conservative ray bounds.

## Executed Evidence

`node --test tests/point-height-field.test.mjs tests/copernicus-window.test.mjs tests/copernicus-source.test.mjs`:
74PASS. Actual pinned Alps/Moscow data pass the shared decoder/bounds and
independent source sampler comparisons. Resumed actual Moscow preparation
retains SHA7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a,
1052676B, zero range requests/transferred bytes (HEAD identity still checked).

Actual Chrome WebGPU page on existing local HTTPS, same reused tab:
144cases at latitudes -70/-10/0/46.5/55.75/80, non-square posting, date-line
crossing, body translations0/149597870700m, two altitudes and absent coverage.
PASS: maximum coordinate error0.00006103515625cells, interior height
error0.00043945303696091287m, weight error0, GPU errors[]. Raw visible result:
`docs/evidence/point-height-field-2026-10-27/gpu.txt`.
An executed old absolute-f32-angle counterexample at55.743125 latitude gives
280.74188232421875 instead of280.75 (0.00811767578125cell error).
Numeric GPU evidence does not establish ordinary image/Jolt/FPS/native parity.

Cursor review7b85712f completed79.686s, no edits, correct isolated candidate
HEAD72daf448. Confirmed v1/v2 assumptions in fine-relief, relief-interests,
camera ownership, RHI capacity and WGSL normal scale. The native code assembles
the shared relief shader but lacks the real detailed-field upload consumer.

Independent Codex Nietzsche01a17c7b added15adversarial tests, exposing live
caller-owned posting mutation, sparse-origin acceptance and coercible blend
widths. Coordinator fixed all three, reviewed tests and closed worker. Initial
full suite failed those7regressions; final full suite PASS1943/15skip/1958total,
35.665s. Final GPU rerun repeats the same144-case result above/errors[].
This includes precision cases at+/-84.99degrees, altitude variation, unaligned
byte views, seam continuity and immutable metadata, not just happy-path data.

## Next Atomic Integration

Version3 must update the binding18 producer/validator/capacity, actor and camera
ownership, coordinate/height/normal queries and render-origin frame publication
together. CPU/Jolt and WGSL must consume the same blended radial surface. No
extra floating mesh, no CPU-only detailed collider under a coarse GPU surface.
Certify local/blend gradients without making all planetary rays use an
unbounded tiny-patch slope. Cross-degree halos, public provenance/licence,
ordinary images, collision, performance and native consumer remain open.
