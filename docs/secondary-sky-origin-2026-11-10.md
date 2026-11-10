# Secondary Sky Uses The Continuation Origin

## Confirmed Defect And Candidate

Specular/Glossy/Glass/Direct continuation miss helpers pass only `rd` to
`getSkyColor`, whose body clipping, altitude, Sun visibility and air segment are
camera-origin evaluations. A fixed reflection therefore changes environment
radiance when the camera moves even if the secondary ray stays unchanged.
Do NOT skip that camera-body query using a secondary MISS as its certificate:
they are different rays, with an additional outward bias on the body query.

`shaders/webgpu/secondary-sky-origin.mjs` is an opt-in POST-assembly transform,
not a runtime flag/default. It routes surviving `ro/rd` and `leaf.ro/leaf.rd`
miss calls to `getSecondarySkyColorAt`. Primary sky functions stay byte-exact.
All atmosphere and Sun-visibility functions are derived from canonical bodies;
no independently authored scattering model, new binding or scratch layout.
The existing `integrateAtmosphereSegmentAt` is reused only if it matches exactly.
Direction, bias, body clipping, twelve scattering and four solar-density samples
remain unchanged. Inputs must be finite, normalized and in the same rebased
metric frame; the caller retains responsibility for bias and segment ownership.

Observer-aperture glare is excluded from secondary environment radiance by
setting its frame-glow factor to zero. The source Sun disk and physical air
scattering remain; primary lens effects are untouched. This is intentionally a
physical correction, NOT bitwise equivalence to the wrong camera-origin result.
Existing water attenuation and Fresnel weights are unchanged at call sites.

## Actual GPU Proof

`tools/secondary-sky-origin-gpu.mjs` owned D3D12 child5956 exited0 in.696s, no GPU
errors. Five64x32cases retain raw inputs and three raw HDR results each:

- Secondary at ground / primary camera200km above it.
- Secondary at200km / primary camera at ground.
- Sun visible from the secondary but hidden by a real box from the camera.
- Camera lens-glare factor enabled, while secondary radiance excludes it.
- The same lens/environment separation in vacuum.

Every candidate output is byte-identical to the canonical camera sky evaluated
with camera relocated to the secondary origin and optical glare disabled.
Each old/new result differs in6144RGB words; alpha remains opaque. The probe
uses shared spherical shell/air math and actual box intersection/Sun visibility;
terrain, cloud transport, local fog, water weighting and full-frame optics are
NOT represented. Orbital ring glow is disabled. The glare input is controlled,
not an executed full camera-frame projection. No game-FPS/startup claim follows
from the two small pipeline compilation times.

Archive `docs/evidence/secondary-sky-origin-20261110/gpu.zip`:30525bytes,
SHA256 `e154207aa131b6c1024696acfeadb6f698d557ce72732991d81c233783e92000`.
`tools/pack-secondary-sky-evidence.mjs` authenticates pins, raw comparison frames,
output equivalence, nonvacuous changes and executed function bodies against the
current transform/canonical factories. Its forged-output test updates the pin
and still rejects the altered data. Function declaration order/blank separators
may differ around the probe entry; individual function bodies remain exact.

## Integration Gates Still Open

Actual transformed Direct/Glass/Specular/Glossy stage modules validate with the
real Naga tool; this is not GPU execution of all those full stages. Independent
review Ptolemy confirmed origin requirements and was closed. Initial probe
assembly failed before GPU use because the controlled camera-glare function
duplicated the shared one; corrected by removing only that shared function from
the probe's source. The failed owner is not reclassified as successful GPU work.

Before activation, qualify real v3 terrain and rebased secondary origins, water
and glass segment ownership (`addPathAtmosphere` can separately use camera
context), complete HDR/frame images and producer-inclusive GPU cost. Reflected
source brightness must remain coherent with the direct source. Do not apply a
MISS shortcut until the exact biased query has a valid geometric certificate.
The published runtime298604ea7 and the user's daylight-stars report are
unchanged by this candidate. Full project goal remains ACTIVE.

Final root `npm test` (concurrency4):6644tests,6606passed/38skipped/0fail,
289.405s. Session50516 terminal0; no Cargo generation or ordinary browser
interaction occurred. All GPU/worker/test handles are terminal.

Follow-up source inspection confirms WATER_SEC_SKY leaves are emitted only in
air (`!inWater`) and retain that air leg's `ro`; this supports the origin route,
but does not prove whole-water transport. Glass `continuationComposeLeg` still
calls camera-based `addPathAtmosphere(color,leg.rd,parent.pathDist)` after leaf
composition. Audit finite-hit origin and sky-miss double-integration explicitly;
do not enable a sky-only correction and describe all glass paths as repaired.
