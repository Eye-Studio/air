# Canonical field graph bridge (OFF)

## Implemented Method

`tools/canonical-relief-field-source.mjs` builds a separate monolithic QA
backend. It restores byte-exact original `globalReliefField` and
`pointHeightCoordinate` scalar functions from the authenticated source rather
than using finite-angle approximation/opaque parent elision. The two point
coordinate bound calls use guarded `airIvPointAtan`. Zero-crossing/subnormal Y
and unsupported X stay UNKNOWN. Parent asin/atan2 width reserve is unchanged.
The opaque policy1 branch is removed: parent and camera bounds plus the full
height-polynomial reserve are required even at actor weight1/mask0.

This does not modify production source or existing split-stage policies.
`relief-query-stages.mjs` independently contains an opaque shortcut and must
NOT be used as a canonical backend without its own change/qualification.
No explicit-latitude or asin-union experiments are admitted here. Physical,
bilinear, mask and primitive-operation domain failures still propagate UNKNOWN.

## Actual GPU Evidence

Set `AIR_RELIEF_CANONICAL_GRAPH=1` and `AIR_RELIEF_ENVELOPE_COVER=1`, then run
`tools/relief-field-gpu.mjs` with Dawn and a fresh output directory.
Child2336 exited0/60.550s on RTX3060Ti/D3D12,9resources destroyed, no errors.
All2461contexts and12305eight-component scalar records match the independent
historical source recording exactly.1611contexts bound8055sampled fields and
all their eight components;850UNKNOWN. Field signs:1335positive,3negative,
273straddling. No policy1 is admitted. UNKNOWN is never a miss.

Single field+five-reference-samples dispatch5.373952ms; pipeline API
preparation47.069239s. Neither is whole-frame FPS or startup acceptance.
Raw archive587382bytes, `docs/evidence/relief-canonical-field-20261112`, SHA256
`c991b1ac6caae06811c7c2cf2cad1a92e8735f067f78b5f0f8c975765a40c257`.
Full shader/input/hierarchy/source hashes are rebuilt by
`tools/relief-field-gpu-evidence.mjs` with explicit canonicalGraph admission;
the old graph verifier cannot accept this capture by default.

Fourteen focused current+legacy tests pass. Controls reject opaque policies,
scalar/source drift, narrowed bounds, malformed UNKNOWN, truncated paired
buffers and useless all-UNKNOWN output. The fixed2461-row checker constraint
was strengthened after capture; shader and GPU result bytes are unchanged.

## Open Integration Gates

Sample enclosure does not prove all continuous ray values or all WGSL allowed
builtin/fusion outcomes. Host field/sidecar/uniform/view epoch ownership and
actual renderer gather/fallback/resolve accounting remain mandatory.
850unsupported contexts require canonical fallback, not a visibility shortcut.
Actor/camera control names are not independently required known by this new
checker; no universal control/coordinate-domain coverage claim follows.
Next bridge must update split-stage opaque policy and quantify full consumer
fallback cost. Compile time remains unacceptable. No deployment or Rocket3FPS
fix is claimed; original goal stays active.
