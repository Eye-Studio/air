# Exact Per-View Sky Solar Data Prototype

## Status

2026-10-29 actual game run is TERMINAL, returned normally to menu. Full-ready
image and logs exist in evidence/sky-frame-host-2026-10-28. Startup completed,
no captured error, but cache-only did NOT establish a useful speedup: early
300frame HUD median57.70ms (RAF, not GPU), later rolling GPU61..123ms was
unstable with RAF eventually~1008ms despite visible/focus=true. This is not a
matched foreground comparison and must not be presented as a measured slowdown
ratio. DirectPrepare remains dominant; cold GlassPrepare216.271s and
GlassSolarLighting136.291s still violate the intended startup experience.
Do not rerun this cache-only candidate as if it solves nested quadrature cost.
It stays diagnostic; public/default unchanged. The actual angular atmosphere
LUT successor is implemented and paired daylight GPU measurements are complete:
`sky-view-lut-2026-10-29.md`. Do not repeat this superseded cache-only run.

Shared producer/consumer factories and actual GPU numeric/usage gate exist.
Browser host integration is now a DIAGNOSTIC opt-in, not a default change or
production deployment. Native exports/layouts/scheduling, actual scene quality
and FPS acceptance remain OPEN. See the browser host section below.

This follows measured DirectPrepare27.07ms and the rejected cooperative
full-frame61.5ms trial, not a claim that data caching is already faster.
See planet-primary-sky-cost-2026-10-28.md for completed cost evidence.

## Shared Method And ABI

`shaders/webgpu/ray-sky-frame.js` derives its camera solar transmission block
from canonical getSkyColorInternal through unique guarded markers. There is
no second implementation of its spectrum/negative-depth/enable rules. Preserve
betaM*0.35 for camera glare, NOT full atmospheric extinction. Visibility factors
remain separate so the consumer preserves original multiplication order.

SkyFrame is exactly TWO vec4f fields/32bytes:
visibility = camera visibility, scene visibility,0,0;
cameraSolarTransmittance = RGB,0.

Producer factory accepts an unstaged scene module, rejects reserved names or
group2 collisions, selects a reachable one-invocation compute closure, writes
group2/binding0 as storage. It contains actual terrain root/mask/DDA dependency
when assembled against the real global-relief source, but NO view integrator.

Consumer factory changes ONLY the two invariant camera sites in canonical sky
and declares group0/binding19 as uniform. All rd-dependent body clipping, stars,
glare, ring glow, view/cloud integration and other sky wrappers remain exact.
Existing ordinary shader factories are unchanged. The module selector now
recognizes the actual WGSL atomicAdd builtin for instrumented fixtures, while
unknown calls still fail closed; no emitted shader math changes from that list.

Future host must allocate distinct per-view buffers with STORAGE|UNIFORM;
produce in an EARLIER compute pass and end it before consuming. Never bind
writable-storage and uniform aliases together. Scene7storage+output1 or
scene7storage+scratch1 fits baseline8; a ninth storage CONSUMER would not.
Frame uniform is not overwritten. Initial policy should produce on EVERY
actual view snapshot, not add temporal reuse/invalidation approximations.

Match scene geometry/resource generation, camera position/packed height,
body/Sun/atmosphere snapshot and rebase to consumers. Do not reuse modulo slots
while stereo or late actor/rigid consumers still need them. Current scene solar
visibility includes boxes/spheres, not character triangles; preserve that scope.
The cooperative camera-depth callback needs explicit adaptation, not an unsafe
global substitution. Native host integration must use the same source/ABI.

## Evidence

- tests/sky-frame-builder.test.mjs: ordinary source unchanged/no binding19,
  exact substitutions, actual producer closure, strict collision/marker checks,
  coefficient mutation propagation, real atomicAdd vs unknown-call rejection.
- tools/sky-frame-fixture.mjs generates actual production producer and separate
  controlled numeric producer/reference/consumer modules from the factories.
- Actual Chrome GPU: production producer pipeline AND32B output layout compile;
  its terrain scene bindings are NOT dispatched by this test.
- Actual numeric GPU:36view datasets/16rays/2304components, maxError0, errors0.
  Real SAME32B buffer is written as storage then consumed as uniform in a later
  pass, no CPU readback between them. Reused across all36views with fresh inputs.
  Atomic counts: per-view solar depth0/1 (atmosphereOFF/ON), camera1,scene1;
  reference per16rays0/16,16,16; cached consumer0,0,0. Output starts poisoned.
- omit=1 correctly FAILS on producer/query counts; mutate=visibility correctly
  FAILS on color33.231876 vs132.471725. Retained AX in evidence/sky-frame-producer-2026-10-28.
- Full Node suite2267PASS/19explicit skips/2286total,0failures49.423s, followed
  by14focused PASS including the subsequently added ordinary-admission guard.

Controlled optical depth, geometry and star/cloud functions isolate cache math
and ownership; these are NOT real planetary scene results, native GPU execution,
production multi-view lifecycle, physical atmosphere accuracy or a speedup.

Reproduce fixture JSON with `node tools/sky-frame-fixture.mjs` into
dist/tests/sky-frame-fixture.json, copy tests/sky-frame-gpu.html there and use
the existing trusted HTTPS server. No new server/native window is required.

## Next Gate

Wire shared shader selection plus per-view producer resources and scheduling in
browser/native, with admission tied to matching graph/layout/buffer owners.
Validate real pipeline resources, OFF/ON/failure/disposal, stereo and rebasing,
then SAME-view total GPU/image/cold-cost comparisons before ordinary promotion.
Do not repeat completed any-hit or cooperative no-win benchmarks as if pending.

## Browser Host Integration Candidate

Shared ray-pass-manifest selects the consumer only for explicit skyFrame=true,
worldGeometry=true, primaryWater=false and non-cooperative atmosphere. Default
and explicit false source emission remain identical. Every transport family
receives the same capability. Index loads the factory and resource owner;
loading them does not turn the feature on. Browser app currently requires
framePerf=1&skyFrame=1 and rejects the conflicting cooperative request.

rhi/webgpu-pro-pipelines.js compiles skyFrame before cached core consumers on
the existing serial compiler queue. Producer uses original scene layout0,
empty layout1, output storage layout2. Consumers extend scene layout0 with
uniform19. There is no aliased read/write view in one pass. Cloud banks share
the cloud-independent producer pipeline, not a duplicate compile.

rhi/webgpu-sky-frame.js owns one32B STORAGE|UNIFORM allocation per view-uniform
resource. Weak registrations allow relief replacement bind groups to retire;
old and new groups share the same per-view output, but keep their own coherent
producer scene resources. beginFrame clears only ownership guards; no upload.
Availability is checked BEFORE view uniform writes, then one producer compute
pass ends before any scene consumer starts. Reusing a uniform key in the same
frame fails closed rather than wrapping/overwriting stereo data. Late output
does not produce again. Submitted work and compiler jobs retire before destroy.

Owner, manifest and host tests cover stereo separation, repeated frame refresh,
relief replacement, no implicit registration, no uniform-alias producer group,
strict profile gates, cloud publication reuse, late output and disposal. These
mock/source tests are NOT actual production GPU or native lifecycle proof.

Host integration checks: full Node suite2283PASS/19skip/2302total,0failures
52.077s, then the added native-validation test separately7PASS with
AIR_WGSL_VALIDATOR=native/target/debug/wgsl-validate.exe. It parses/validates
55actual modules: producer plus clear/cloud staged and atomic consumers.
No native host resource scheduling/pipeline/dispatch acceptance follows from
Naga. Browser npm run build PASS105.3s/app.3320cc88d0.js; it predates the final
cloud-producer-reuse/strict-admission refinements (clear-world math unchanged).
Existing same-tab actual game run uses that exact bundle, fixed qa=planet-shadows,
framePerf=1&gpuPassPerf=1&gpuStagePerf=direct&skyFrame=1. Producer ready7344ms;
final image/full-ready frame cost is not accepted until the run finishes.

Codex air_platform Aristotle01a183b6-1a35-73a2-b704-4c5e795f675b implemented
the two scoped owner/test files and updated seven integration-test mocks/guards
in a separate bounded follow-up. Coordinator reviewed/integrated and executed
full suite. Worker completed and closed; no additional paid Cursor retry after
its previous empty timeout. Cursor health must be rechecked before next dispatch.
