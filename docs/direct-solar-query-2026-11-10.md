# Surface Solar Extinction Query Split

Previous turn was progress: optional sky bank/owner wiring committed and pushed
as14b88ae48, no ordinary activation. This step addresses another measured
compiler closure without weakening the lighting model. Goal remains active.

## Shared Source And Invariants

`shaders/webgpu/ray-direct-solar-query-builder.js` transforms an explicit dry,
clear, non-aperture16B Direct graph into seven stages with48B records. Original
prepare/local/solar-visibility remain. New solar-air prepare and canonical body
query precede the original solar-color stage and compose. No default builder,
browser game selection, native host or selected public distribution is changed.

Prepare copies the canonical solar prefix including resolved directional/cloud
visibility. Demand requires ordinary non-ring/nonemissive geometry, enabled
Sun, positive source intensity/diffuse response, final nonzero visibility and
enabled atmosphere. Cloud hit/distance conditions are NOT extinction admission
conditions. Strict cloud stub validation currently rejects actual cloud graphs.
Night/city tail and original color addition stay in the original solar function.

The independent root starts at receiver `ro+rd*hit.t` plus radial up times the
canonical bias, toward normalized Sun. Directional shadow's different ray is
not a substitute. Body query is canonical at all radii, including <=1. Resolver
replaces only the root lookup in opticalDepthToSun; original negative-root
sentinel, atmosphere shell clipping, four density samples and Beer law remain.
Drift guards cover receiver position, Sun direction, radial bias, optical call
arguments and exact prefix gates. Independent Lovelace source review confirmed
these invariants, not execution or performance. Reviewer closed.

Record fields: color0,visibility12,origin16,state28,root32,stride48. State0 is
uninitialized,1 inactive,2 pending,3 ready,4 consumed,5 invalid. Ordinary initial
prepare resets records; air preparation resets every pixel, body only accepts
pending work, nonfinite roots reject, resolve consumes exactly once. Missing
resolve is detected by unconsumed scratch state; compose itself remains the
canonical color writer, not a general scheduler-completion monitor.
All scene/view bindings and16B dynamic tile ABI remain unchanged.256-squared
tile scratch is3MiB, not a full-frame allocation.

## Executed Evidence

`tools/direct-shadow-frame-gpu.mjs` now accepts `solar` alongside its unchanged
previous modes. `tools/direct-solar-query-bounded.mjs <dawn-index> <fresh-out>`
owns one child with300s deadline, no shell/process-name kill. Actual child18476
finished exit0 in208.265s, owner session68516 terminal. Chrome was left open as
the user requested. No other GPU test or Cargo generation overlapped the probe.

Actual Earth/ETOPO primary buffers, house/floor/headlamp witnesses and two
unequal tiles match the authenticated earlier canonical frame fixture. Four
headlamp modes times four captured outputs: every F16 word identical, observed
ULP0. Each positive last-tile record is inactive or consumed, with >100 consumed
surface queries. Missing air prepare/body/color controls expose respectively
12288/3382/3382 unfinished last-tile records. GPU validation/errors zero.
This is full Direct fixture evidence, NOT actor/post/presentation or game startup.

Compile-only observations on current Dawn0.6.2/D3D12 RTX3060Ti: primary13.99s,
unchanged prepare79.65s, local59.96s, solar visibility36.92s; new air prepare38.7ms,
body12.109s, solar color68.5ms, compose40.6ms. No controlled cold-cache ratio.
Remaining prepare/local/visibility still dominate; no total-startup fix claim.
Chrome contention disqualifies isolated FPS/budget claims from raw timestamps.

`tools/pack-direct-solar-evidence.mjs` authenticates receipts, packets, outputs,
states and raw timestamps against retained canonical bytes. Archive:
`docs/evidence/direct-solar-query-20261110/qualification.zip`,12995854B,
SHA256b679f628763d595b5793ed5ccebdf3e7ac4f57ae45bedc324bf7c4f9bb68e027.
Later CPU drift guards do not change emitted WGSL; evidence test compares all
seven current modules against executed bytes. Reauthenticated fake completion
is rejected after integrity checking, not merely by a mismatching archive hash.

Focused final8tests (factory5/evidence3) pass, including seven actual Naga
modules and current WGSL equality. Prior sky factory/evidence23tests also pass.
Full root6321tests/6283pass/38skip/zero fail274.30s, session45238 terminal exit0,
`.air-agents/direct-solar-final-tests-20261110.log`. The three new evidence
tests were added after full-suite enumeration and passed in the focused run.
No browser build or deployment here; active native export did not change.

## Open Gates

Controlled surface-specific Sun/atmosphere threshold, emission, small-radius,
night and stale-generation GPU matrix is still required: the real full-frame
fixture above does not cover those combinations. Common composition with sky
and local query ABIs, ordinary/native bank wiring and a controlled full-frame
cost gate remain open. Continue the local and solar-visibility compiler roots;
do not treat this one isolated source split as fulfillment of NVIDIA startup,
lighting/night feedback or the complete platform-parity goal.
