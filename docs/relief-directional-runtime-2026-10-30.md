# Shared Directional Relief Bounds

## Implementation

`shaders/webgpu/ray-relief-directional.js` registers the pure shared
EngineReliefDirectionalBuilder. `ray-pass-manifest.js` applies its transform
before stage-function pruning, only to SpecularExpand. Browser RHI admits it
for dry world geometry with global relief; explicit false retains the previous
graph. Clear/cloud banks share that immutable capability. Native assembly loads
the same builder and admits it only when its input profile supplies global relief.
Native currently lacks browser relief-packet parity; no native speedup is claimed.

No new bindings, resources, dispatches, data packets, field/root changes or
quality reductions. Existing unsupported domains retain the previous scalar
bound. The helper uses version3 parentVersion1 regional ERP; version4 and absent
regional support fall back. Parent-only admission requires positive component
field and grazing direction. Point blend includes both component derivatives,
height difference over the shared reach, and both active blend-weight rates.
The outward f32 margins are empirical, not a portable rounding certificate.

## Evidence

Actual captured5052reflected rays:3947positive roots, zero root-bit differences
or GPU errors; queries75995->63616/max1025->490. Isolated ABBA3.883->1.827ms
is a microbenchmark, not frame time. GPU enclosure1384states x17positions has
zero normal violations and22799detecting negative-control sample violations.
Detailed private investigation: docs/actual-relief-tails-2026-10-30.md.

Same-document fixed Earth scene, candidate/reference/candidate,240submitted
frames each (last120actual timestamps): GPU47.415296/57.344000/48.660480ms;
SpecularExpand8.192000/18.284544/8.257536ms. Whole-GPU reduction15.1..17.3%.
No timestamp truncation; visible/focused; errors[]. The decoded JPEG scene ROI
(0,180,850,740),629000pixels, is exactly equal in both candidates to reference.
This is not raw HDR, ordinary foreground FPS, locked clocks, or all views.
ROOT evidence prefix docs/evidence/planet-regression-isolation-2026-10-30/blend-erp-.

New integration tests prove byte-identical final WGSL to the GPU-tested tools
candidate, all five stages across dry/full and clear/cloud profiles, including
20actual Naga validations. Factory omission/explicit-OFF leaves prior graphs
unchanged; invalid capabilities, source/dependency drift fail closed.

## Remaining Acceptance

Clean main-based release build, full suite, ordinary browser startup/image,
menu reentry, Orbit/Lab regressions, native compilation, public delivery and
cross-adapter performance remain separate gates. This is not final Earth FPS,
whole-planet data quality, native parity or completion of the overall goal.
