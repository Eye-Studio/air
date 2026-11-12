# Prepared Imagery Catalog

Source audit found no repeated JPEG decode,1024-square composition or texture
upload for a stationary completed imagery window. Those expensive paths already
short-circuit. Do not present this change as the cause/fix of reported3FPS.

One recurring cost was real: the prepared photo catalog was revalidated and
its tile geometry/zoom levels rebuilt on every plan call. Shared world-layer
createPlanetDetailPlanner now snapshots geometry/address entry primitives,
validates the SNAPSHOT (not a separate getter read), and prepares levels once
per catalog generation. The ordinary browser detail pack uses that planner.
Standalone planPlanetDetail retains live validation for dynamic catalogs.
No whole view-plan cache: camera footprint/height/parent changes still recompute
selection every call. Streamed readiness/failure/retry and layer membership
remain live. Nested source metadata is intentionally not deep-frozen.

New catalog generations require new planners/packs. Malformed catalogs now
fail during pack construction before IO/resources begin, even out of view.
Returned arrays are fresh; prepared tile/address records are frozen so an old
result cannot poison future geometry. All source counts/layer budgets and
physical/photo coverage policies remain unchanged.

54 focused tests PASS in research and selected checkouts: prepared/live parity,
dateline/footprint cases,120 repeated host plan calls without catalog rereads,
getter mutation, caller-result mutation, provider failure/retry/cancellation,
partial publication and bitmap budgets. Selected browser ES-module bundle
passes with19 inputs and no warnings. Initial tool-only default-IIFE probe
warned about import.meta; corrected ESM probe is the applicable result.
This establishes removed repeated catalog preparation, not wall-time/FPS or
GPU/image acceptance. No shader/terrain/collision change; delivery pending.

## Delivery

Selectedmaina4ca3dffe360c7472ac69272743185751184e07d; deploy43189921154
completedSUCCESS. Independent trustedHTTPS verification confirmed exactrevision,
sixbundles/fourUIassets. BuiltAt2026-11-12T09:18:33.567Z;
app.f603d38676.js1884589B, character.dfef26eb70.js1132999B.
DeliveryCLOSED; no repeated deploy/polls/Telegramtests. No ordinary Rocket FPS
measurement or visual acceptance. Existing localdist and browser state untouched.
