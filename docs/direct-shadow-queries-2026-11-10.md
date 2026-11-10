# Shared Staged Local Shadows

## Implemented Candidate

`shaders/webgpu/ray-direct-shadow-query-builder.js` transforms an actual ordinary
dry compact Direct graph. No copied intersection/shadow equations or weaker
relief mode. Canonical body and posed-character query functions remain literal.
Water/aperture/repeated transformation rejects. Default graphs remain unchanged.
This factory is NOT yet activated by the ordinary browser/native graph.

Per tile: prepare -> per-emitter producer/body/character/body/reduce -> local ->
solar visibility -> solar color -> compose. Headlamp is emitter0, then up to8
line lamps. Immutable no-line source uses only1 repetition. Unique compiled
catalog9 modules; execution50dispatches with lines or10without. Do NOT compile
duplicates or parallelize emitter repetitions. Cursor belongs to each pixel's
scratch, not an overwritten CPU uniform.

ABI240B/pixel: existing color/solar0..15, cursor16, factor20, count24, error28,
visibility[9]32..67, readiness68, five32B samples at80. Same two group2 bindings
and16B tile uniform. At256square scratch15MiB, not full-screen storage. This is
more traffic/dispatches than old16B compact local lighting; total cost is OPEN.
Sample fields: origin/state at0/12, direction/distance16/28. Reset every producer;
readiness is consumed/reset by reduction. Missing/invalid work latches error and
never becomes visibility1. Preserve headlamp character-before-body and sampled
line body-before-character; analytic lines remain character-only. Threshold2.5
intentionally selects analytic headlamp but sampled lines, as original source.

## Actual Evidence

Controlled13x7 synthetic primary hits, actual original vs staged local transport,
poisoned reusable240B scratch:22cases each for lit/unlit source variants. Cases
include all modes and1.5/2.5 boundaries, emissive/miss/ring/opposite-normal pixels,
eight real lamps, disabled sources/shadows, actual body blockers, capsules and a
real triangle BVH. ALL accepted color words are bit-identical, not merely below
the tool's2e-5 safety threshold. Body blockers change204channels in lit and168
in unlit. Extra lamps change204channels with lines enabled and0when disabled.

Negative GPU controls omit producer, character, first/second body dispatches,
and inject malformed count/state. Relevant unfinished work latches errors;
omitting the unused first body in no-line/headlamp-only mode correctly remains
equivalent. Images/ordinary geometry/whole-game performance are NOT tested.
QA manually initializes scratch and bypasses original prepare/solar/compose;
these remaining modules passed Naga, not full execution in this fixture.

Final full-relief body query D3D12 pipeline14232.21ms, errors0. Smaller local/
producer/character/reducer modules compile separately; controlled no-relief
fixture stages each<550ms while original local reference12109.10ms. No controlled
cold-cache ratio, full startup speedup, GPU frame-cost or FPS acceptance.
Actual installed Naga validates18 full-source lit/unlit modules. Native runtime
and browser scene integration are still OPEN.

Independent read-only review Rawls confirmed cursor/tile host plan. Hooke found
no blocking semantic defect and identified missing negative GPU controls;
coordinator subsequently added character/first-body/malformed-state/count cases.
Both agents closed; Cursor breaker remained closed, no paid retry.

Archive docs/evidence/direct-shadow-queries-20261110/qualification.zip:970225B,
SHA25637cfaf3f8e28a218580dd41e8771f4cf043bf77b6b9ae34c123de681d7983e50.
Contains actual raw colors/scratch, input packets, WGSL, compiler/owner/Naga
receipts. Tests reconstruct every accepted color word and rejection counts.
Full root suite before later smoke-air edits:6255tests/6217PASS/38skip/0fail.

## Next Integration Gate

Wire unique stage catalog and repeated execution IDs separately into browser
transport creation and native export/ProTransportPass schedule. Existing browser
transport accepts repeated stage descriptors, but existing Pro pipeline setup
uses the old fixed catalog. Keep per-eye immutable snapshots, tile-major order,
queue-fenced buffers and no write-after-encode uniforms. Measure producer-inclusive
cost before default promotion;50dispatches/tile may offset compiler gains.
Do not restart the already qualified microprobes or claim the public33% loading
problem fixed. User redirected this turn to white smoke/astronaut sunrise lighting;
smoke source-air follow-up is separate in docs/rocket-smoke-air-2026-11-10.md.
