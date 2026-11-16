# Conforming terrain current-scene identity

CPU-only current-fixture preflight passed against the pinned original Rocket
archive, using the existing profile, camera-residency and RHI-input builders.

The first attempt rejected a host-shape mismatch: fixtures allocate128 F32
words, while archived identity uses a zeroed124-word mask. The adapter now
accepts exactly124 or128 finite F32 words and constructs that same mask using
camera4..6, body56..58, height59 and radius89. Physical length is reported.
Trailing words cannot change the mask. Packet/view/origin/point-frame and
restored-stream checks remain unchanged; no authority was repinned.

## Evidence

`node --test tests/conforming-terrain-rhi-seed.test.mjs`:8 passing tests,
including malformed lengths, trailing-word invariance and identity drift.
One corrected current preflight passed with system-trusted TLS:
`node --use-system-ca tools/conforming-terrain-rhi-preflight.mjs <https-origin> <new-output.json>`.
Output must be a new file in an existing directory.

- Packet SHA-256:af4ac1fa0a4b1e079281edb9604ec38c427f7aabe0aadcd84480b8ed0a1f3b67.
- Masked frame SHA-256:7352224929d40a74deba9579801a47a84b0ec49117f475cf83ab7be1a9f99c62.
- Exact original512x320/FOV70 view policy matched; restored4666 triangles.
- GPU runs, seed-construction queries, solves, census and preparation:0.

Acquisition/residency may query terrain; these queries were not instrumented.
Zero-query restoration does not imply zero-query acquisition. This is snapshot
compatibility, not current-generation, continuous-field, physics, full-frame
image, startup, ordinary FPS or native acceptance.

## Implementation

`tools/helpers/conforming-terrain-rhi-seed.mjs` pins archive/source bytes and
restored streams. `tools/conforming-terrain-rhi-preflight.mjs` runs CPU-only
acquisition and matching without Dawn. The seed keeps its preparation-relative
anchor; the seeded raster route must not add render origin again.
Next: full production-RHI coverage/fallback image and cost comparison, preserving
canonical secondary rays. No runtime registration or deployment yet.

The explicit QA flag `AIR_CONFORMING_TERRAIN_RHI=1` in
`tools/rocket-rhi-frame-gpu.mjs` now selects this restored mesh instead of old
seed preparation. It requires `AIR_ROCKET_CAMERA_RESIDENCY=1`, excludes other
experimental modes, verifies the actual encoded124-word source mask and camera
basis, and retains per-encode frozen-view guards. Six wiring tests pass.
The existing same-owner ABBAAB protocol remains8 warm/16 measured frames per
cohort with a480-second owned deadline. This wiring alone proves no image or
performance result; the full GPU run is a separate gate.
