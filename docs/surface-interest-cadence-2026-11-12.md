# Bounded centre-view residency hints

The ordinary browser host previously called surfaceViewInterest every frame
while camera terrain or imagery residency was enabled. Its relief callback can
perform up to256 CPU field samples per distinct moving-camera ray. Exact-ray
memoization does not reuse rays after camera motion. The separate15-ray imagery
footprint already has a100ms scheduler; the centre hint did not.

Shared implementation: `engine/terrain/surface-interest-sampler.mjs`.
Browser port: `env/browser/global-relief.mjs`; caller: `env/browser/app.js`.
This is IO planning only, never collision, rendering, autofocus or visibility.
The callback and refreshed result are unchanged. Stable small motion may reuse
the prior hint for less than100ms. Refresh is immediate for provider identity,
body center/radius/geodetic model, time reversal, normalized-forward dot below
.99, or displacement reaching the smaller of1m and10% of prior positive range.
Zero/invalid range uses1m. Vectors/config/results are snapshotted so mutations
cannot alter cache admission. Provider closures must be immutable; replace the
query when the published field changes, as the existing browser host does.

34focused tests pass, including actual browser host block evaluation with real
EngineWorld geographic calculations, no-consumer omission, backwards time,
mutation, invalidation and existing imagery/footprint/CPU-profiling behavior.
Sixty small-motion display requests produce8..10 callback calls, not60; every
refreshed result exactly matches the original world function. These are callback
counts, NOT wall-time savings, browser FPS or a fix for stationary Rocket3FPS.
The isolated browser module esbuild bundle succeeds (94.8KiB); no existingdist
or user browser tab was overwritten/reloaded. Native integration/runtime visual
acceptance and production publication have not occurred for this change.

Reproduce:
`node --test tests/surface-interest-host.test.mjs tests/surface-interest-sampler.test.mjs tests/frame-perf-world-host.test.mjs tests/planet-imagery-view-host.test.mjs tests/planet-view-interest.test.mjs`
