# Bounded centre-view residency hints

## Selected Release Follow-Up

Selected clean-main d66916ed8375131d5d23ad575c06f931c34fed38 now includes only
this shared sampler, browser adapter/app wiring, focused tests and knowledge.
No unrelated terrain construction, shader/source or native/mobile changes.
34selected tests PASS, isolated browser port bundle19inputs/95943B PASS with
sampler inclusion. Independent review confirms downstream IO-only use and
new published surface/query identity invalidation; no timers/resources to drain.
Existing query constructor assumes fixed radius/model per scene lifetime;
mutable-body support is a separate preexisting limitation. Prior realCPU
evidence below is component evidence, not fresh selected/browser performance.
Main push accepted; deploy43181344789 COMPLETED/SUCCESS (build/push/deploy/public
verification and normal Telegram deployed card). Independent trusted HTTPS
verification confirms exact d66916ed8375131d5d23ad575c06f931c34fed38,6bundles and
4UIassets; builtAt2026-11-12T08:17:24.906Z. app.5dc6f86a7a.js1883920B,
character.3313d034e6.js1132567B. Delivery CLOSED; do not repoll/redeploy or send
extra notification tests. Public contents are verified, NOT browserGPU/FPS.

## Original Component Evidence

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

## Actual CPU Field Control

`tools/surface-interest-real-cpu.mjs` ran once successfully with the actual
Rocket near-ground v4 actor/camera field and a controlled0.005m/frame eastward
path (60virtual60Hz requests). ABBAAB, fresh ray query per cohort, no GPU work.
Baseline180callbacks/23400field samples versus sampled30/3900. Every refresh
matches the same-frame baseline; retained hints refer to their recorded earlier
source frame, never masquerade as exact current intersections.

Batch CPU walls: baseline6.11..7.26ms versus sampled1.56..1.78ms per60requests.
No timing threshold or browserFPS claim: this is a small absolute CPU saving,
not an explanation/fix for stationary Rocket3FPS. Initial scene/data setup is
outside batch timing; no browser, native renderer or production delivery tested.

Selected raw reports/path/settings and all eight actual source snapshots:
`evidence/surface-interest-real-cpu-20261112/`. The12.89MBfield bytes remain in
the original `.air-agents/surface-interest-real-cpu-20261112` capture; only their
hash/size are tracked here. Offline test validates source hashes, scheduling,
callback counts, recorded query counters and every refresh/aged result; it does
NOT recompute all field samples or independently validate the DEM ray solver.
