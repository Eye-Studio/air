# Exact Per-View Sky Solar Data Prototype

## Status

Shared producer/consumer factories and actual GPU numeric/usage gate exist.
NO ordinary browser/native admission, index script loading, default change,
gameplay image/FPS improvement or production deployment. Host scheduling,
native exports/layouts and stereo/late-view lifetime remain OPEN.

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
