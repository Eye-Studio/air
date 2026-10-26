# Planetary Resident Cell Foundation

This checkpoint targets the actual planet, not a detached terrain plane. It is
not ordinary-scene global terrain acceptance and does not enable a new default.

## Implementation

- `engine/world/terrain-cell.js`: pure body-fixed cube-sphere addresses with
  six faces, canonical longitude/poles, immutable center anchors and bounded
  levels 0..30. Keys do not depend on camera position or world translation.
- `engine/terrain/regional-stream.js`: explicit `cellAddressing: 'cube-sphere'`
  plus injected `terrainCell` reuses the existing single-builder, cancellation
  and host-owned peek/consume publication contract. Cell size is one quarter
  of patch half extent; geometry remains a bounded local ENU mesh.
- The controller accepts declared EGM2008 input without relabelling it as
  Terrarium. Manifest projection/provenance and generated datum must agree.
- Coverage checks reject the opposite hemisphere; XZ projection alone can
  incorrectly accept an antipodal point inside a local footprint.
- `engine/terrain/height-grid.js` samples ALL patches in a body-relative f64
  frame. Previously only lattice patches did so. Real ETOPO slopes at world
  translation 1e12 exposed nonconvergent vertical iteration from cancellation.

## Evidence

`node --test tests/terrain-global-cell.test.mjs tests/terrain-regional-stream.test.mjs tests/jolt-geographic-terrain.test.mjs`

31 tests pass: six faces, date line, poles, centers, immutable keys, full-globe
reanchoring, actual permanent ETOPO source at Alps/Himalaya/poles/dateline,
legacy regional lifecycle and existing actual Jolt WASM mesh contacts.
The Jolt tests are existing local mesh contacts, NOT global cell publication.
Cube seam tests compare the recovered geographic point at 1e12 translation;
sub-mm rounding can select either neighboring face at an exact boundary.

Full `npm test`: 1551 pass, 15 skipped, 1566 total, zero failures.
`npm run build`: PASS. These are source/build checks, not GPU validation.

Cursor worker `terrain-global-cells-20261026-v1-7e571825` completed the pure
address helper/tests in isolation. Coordinator reviewed/integrated it, added
controller/source tests and fixed the revealed hemisphere/precision defects.

## Open Gates

Browser ordinary streaming still uses the authored local lattice and nine
Terrarium source tiles. This new controller mode is not yet selected there.
Global physical interest/dormancy, atomic Jolt/render reanchoring, detailed LOD
joins, broader permanent imagery, native consumers and foreground GPU/FPS
acceptance remain open. The ETOPO overview is roughly 18km source resolution,
not detailed geographic terrain. No new visual/runtime acceptance is claimed.
