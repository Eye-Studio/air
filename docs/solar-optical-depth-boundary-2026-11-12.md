# Solar Geometry / Quadrature Boundary

## Consolidation: Supersedes Candidate Below

The newly added solar-optical-depth-boundary.mjs and its test were removed:
they duplicated existing `sky-query-resolved.mjs`, `sky-volume-query-gather.mjs`
and `sky-query-color-stage.mjs`. Those already implement exact independent
geometry roots with canonical density/scattering math and support RGB transport.
The earlier sections below are historical, NOT instructions to reconstruct
the duplicate. See `sky-query-color-2026-11-06.md`: complete captured sky color
was exact, but producer-inclusive GPU median11.338ms exceeded reference6.554ms.
Do not repeat that unchanged schedule or present it as a fresh optimization.

New evidence: `tests/atmosphere-rgb-query-adapters.test.mjs` now constructs
the actual slow Specular Solar module from current runtime providers and pins
its complete SHA f3b7f6fa62363dc3c92e6a19c24240e2654ca1fa355d30ecbe99f7ef9039b2d3.
The existing resolved-root transform admits it. Reverse substitution proves
the RGB integrator, including its zero-irradiance guard, retains every other
byte. Selected resolved sky closure excludes intersectGravityBody and passes
Naga. This closes actual-source admission, NOT execution/performance acceptance.

Verification: atmosphere-rgb-query-adapters5PASS/0skip; sky-query-resolved and
sky-query-color-stage21PASS/0skip. No GPU dispatch, default renderer change,
dist rebuild, server/tab action or deploy. Whole-game startup/FPS remains OPEN.

## Historical Candidate Notes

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
3 PASS. Checks canonical quadrature byte preservation, one unchanged geometry
query, geometry-free helper, unchanged integrator tail, and fail-closed source
drift/repeated transformation.

Follow-up adds `appendResolvedAtmosphereSegment`: a separate unused function
accepts raw canonical view-body hit and array<f32,12> solar optical depths.
Only its signature and two exact query sites differ from the original; a
reverse-substitution test proves the rest of the integrator is byte-identical.
Original segment and all normal callers remain unchanged. The supplied depths
must correspond to original sample positions AFTER identical body clipping,
same frame/body/DEM/uniform residency and sample index. This is not a valid
input format for an approximate LUT or arbitrary secondary-origin samples.

Full current Specular source from tests/helpers/ray-transport.mjs, transformed
by both functions, passed native/target/debug/wgsl-validate.exe via stdin:
`PASS Naga; no GPU pipeline or dispatch executed`. No Cargo regeneration or
application/browser action was performed. There is no producer, storage-buffer
ABI, dispatch or runtime wiring yet. GPU equivalence, performance and cold-start
acceptance remain OPEN.

Independent review found an important admission limit: that Naga check used
raw factory defaults, NOT the retained slow f3b7 SpecularSolar module. The
latter returns AtmosphereTransport and guards solar-depth evaluation when
irradiance is zero. The current transform correctly rejects that different
signature; it is NOT yet a candidate for the actual slow graph. Next work must
support its RGB transmission and preserve the solar-disabled branch before
any performance experiment. Also harden function extraction against comments
and duplicate real declarations. Source tests currently cover only legacy
vec4f factory input. Do not promote this result as runtime-target validation.

Next: construct a bounded continuation-local query record with exact original
sample positions and raw body-hit values. Keep original accumulation order and
camera-origin policy; an Expand miss is NOT a certificate for the legacy
camera-origin sky ray. Only after complete-record equivalence should a scalar
query producer plus geometry-free consumer be GPU-tested. Include producer,
buffer traffic and aggregate compilation cost. Existing sky fields failed
sharp twilight qualification and cannot silently replace canonical samples.
