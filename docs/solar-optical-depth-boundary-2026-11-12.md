# Solar Geometry / Quadrature Boundary

Status: source-only candidate, NOT runtime-wired or deployed.

Independent audit of retained SpecularSolar f3b7f6fa62363dc3c92e6a19c24240e2654ca1fa355d30ecbe99f7ef9039b2d3
found twelve atmosphere quadrature samples each reaching opticalDepthToSun,
then canonical body/terrain/global-relief intersection. This is a dependency
finding, not proof of the compiler transformation responsible for the recorded
42.170s API interval. Six/seven-stage and cooperative rejected experiments in
specular-solar-splits-2026-10-28.md must not be repeated unchanged.

`shaders/webgpu/solar-optical-depth-boundary.mjs` now extracts the unchanged
density quadrature into opticalDepthToSunWithBodyHit. The original wrapper
still computes the exact biased canonical body query. The helper accepts its
raw signed result, retains blocked > 0, and preserves the four density samples,
their order, shell range and negative blocked sentinel. No LUT, visibility=1,
sample reduction, secondary-origin correction or approximate sky substitution.
No normal module registry imports this candidate.

Verification: `node --test tests/solar-optical-depth-boundary.test.mjs`:
2 PASS. Checks canonical quadrature byte preservation, one unchanged geometry
query, geometry-free helper, unchanged integrator tail, and fail-closed source
drift/repeated transformation. These are source checks only; no Naga, pipeline,
GPU equivalence, performance or cold-start acceptance is claimed.

Next: construct a bounded continuation-local query record with exact original
sample positions and raw body-hit values. Keep original accumulation order and
camera-origin policy; an Expand miss is NOT a certificate for the legacy
camera-origin sky ray. Only after complete-record equivalence should a scalar
query producer plus geometry-free consumer be GPU-tested. Include producer,
buffer traffic and aggregate compilation cost. Existing sky fields failed
sharp twilight qualification and cannot silently replace canonical samples.
