# Parent Coordinate Reference Motion

Implementation: `engine/world/parent-reference-coordinate-motion.mjs`.
Shared exact-reference jet operations: `engine/world/reference-interval-jet.mjs`.
The point coordinate module now imports these same operations without changing
its formulas. Canonical source is `globalReliefDirection` and
`globalReliefLatLon` in `shaders/webgpu/global-relief.js`.

The parent reference differentiates both normalizations, longitude atan2 and
latitude asin over the outward-F32 parameter bracket. It requires positive
normalized Z and strict nonpolar Y over the entire interval. The rounded-F32
degree multiplier defines the chosen smooth reference, not the error behavior
of every WGSL implementation. Longitude and raw ERP row rates are returned;
clamped row, polar interpolation and height sampling are not certified.

The existing GPU coordinate enclosure and its UNKNOWN status are retained
separately. This CPU-only module is not enabled in runtime rendering and does
not establish first-hit correctness, normal quality or frame-rate improvement.

Verification: `node --test tests/parent-reference-coordinate-motion.test.mjs
tests/point-reference-coordinate-motion.test.mjs
tests/point-sample-reference-motion.test.mjs
tests/point-actor-mask-reference-motion.test.mjs` passed all 22 tests.
New controls cover 101 independently evaluated analytic ray points, zero-angle
GPU uncertainty, invalid domains and zero velocity. Independent formula review
by Popper found no formula issue, and required the reference/GPU distinction
and original source grouping to remain explicit.

Next: parent sampled height/blend rates and composed-field error, followed by
source-owned first-root and normal acceptance. No new GPU run or deployment.
