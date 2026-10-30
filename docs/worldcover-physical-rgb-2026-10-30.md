# WorldCover Physical RGB Correction

## Cause

The old source declaration treated the collection wavelength list as physical
TIFF channel order and reversed channels 0 and 2. The actual N23E000 TIFF GDAL
`bands` metadata declares B04/red, B03/green, B02/blue, B08/infrared. The old
prepared PNG therefore already contained the wrong colors before lighting.

Ordinary Earth primary-hit readback on diagnostic 19b953bb measured 52,912 body
pixels, finite normals/albedo, body distances 2.104..1017.471 m, and mean linear
albedo [0.120842, 0.192496, 0.286612]. CPU camera terrain clearance was 1.4704 m.
The cooked tile at 23N/0E contained RGB [117,145,174], consistent with that blue
GPU material. This disproved the broad missing-body-intersection hypothesis;
it does not certify all terrain geometry, collision, or performance.

## Implementation

- `engine/world/worldcover-source.mjs`: physical RGBNIR ordering and a new
  conversion recipe, with unchanged reflectance scaling and nodata policy.
- `tools/cook-worldcover-tile.mjs`: validate actual asynchronous GDAL band
  metadata before reading rasters; fail closed on unknown ordering.
- `tools/migrate-worldcover-rgb-pack.mjs`: verify the old manifest, compressed
  and decoded hashes, geographic identity, dimensions and containment before
  writing an immutable new pack. Exact red/blue permutation preserves alpha.
  Provenance explicitly records cooked-pixel migration, not TIFF recooking.
- Separate annual-v3 pack and versioned provider/cooked-storage namespace must
  prevent immutable browser caches and existing annual-v2 assets from being
  mistaken for corrected imagery. Raw COG source cache remains reusable.

## Evidence And Limits

Offline migration: 14 PNGs, 7,930,418 PNG bytes; 7 focused tests passed. Old
files remain untouched. Preparation SHA256
`c2def013d8858c4535295d6ca0b0e73935d526e6f6bef95acf6256212fd56d2a`.

Actual source recook at 23.00001N/0.00001E, LOD14, completed locally:
`tiles/14/16384/6098.png`, 42,678 bytes, SHA256
`b5a752c7ac9bc72e94347ebc909d4a986d45c49236b96ae456bed979d4a773de`.
N23E000 used zero requests; N22E000 needed one 1,753-byte metadata request.
Both validated the source band metadata. This is one actual source sample,
not worldwide photographic acceptance or a frame-time improvement claim.

Delivered successor: docs/worldcover-rgb-release-bc7877c9-2026-10-30.md records
actual tests, local GPU readback and public hashes/routes. Final appearance,
ordinary public FPS and native gameplay remain separate open acceptance gates.
The performance regression goal remains open.
