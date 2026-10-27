# Ten-Metre Planetary Photograph Preparation

## Source And Scope

ESA WorldCover2021 annual Sentinel-2 RGBNIR composites are approximately10m
photographic/reflectance data, NOT the categorical WorldCover land-cover map.
Official sources:

- https://esa-worldcover.org/en/data-access
- https://registry.opendata.aws/esa-worldcover-vito-composites/
- https://remotesensing.vito.be/news/simplify-your-processing-worldcover-annual-composites
- https://documentation.dataspace.copernicus.eu/Data/SentinelMissions/Sentinel2.html

The source is public/no-account CC-BY4.0, with attribution preserved in
`engine/world/worldcover-source.mjs` and the tracked preparation manifest.
It is a yearly composite, not live imagery or physically calibrated PBR
albedo. Coverage/existence is not guaranteed by constructing an address:
the supported latitude interval is[-60,83), poles/ocean/no-data require the
existing planetary parent. Official full RGBNIR volume is about8.5TB/year;
this implementation does NOT bulk-download that dataset or claim it exists
locally. Source COGs are1degree EPSG4326,12000square,uint16x4,PixelIsArea.
Band order B02/B03/B04/B08 is blue/green/red/NIR, not RGB/NIR by filename.

## Implementation

- `engine/world/worldcover-source.mjs`: pure source addressing, canonical
  longitude, real source coverage, ERP2:1 output addressing, scale0.0001,
  gain1 linear reflectance and explicit IEC sRGB display encoding. No hidden
  white/exposure adjustment. All-zero visible bands mark missing data.
- `tools/verified-cog-source.mjs`: preparation-only GeoTIFF.js source, exact
  HTTP206 ranges, ETag/If-Match/Content-Range and identity encoding. Refuses
  full-file responses, mutable generations, truncation or over-budget bodies.
  Source ETag is NOT a whole-TIFF cryptographic checksum. Persisted individual
  ranges each have SHA256 and exact byte size, rechecked on reuse.
- IO is serialized per source, max128GETs/32MiB transferred per COG, max4COGs
  per output tile, max4MiB/range and30s/request; whole tile deadline180s.
  Cached ranges do not consume transfer budget. Decoder crop<=1.2Mpixels per
  COG; one512square output, not whole12000square TIFF allocation.
- `tools/cook-worldcover-tile.mjs`: arbitrary supported lat/lon -> ERP output
  zoom11..14, source grouping across degree boundaries, bounded source crops,
  half-texel centers and bilinear interpolation in linear reflectance. Nodata
  is coverage-weighted during interpolation, then unpremultiplied for straight
  alpha PNG. This preserves holes instead of drawing opaque black pixels.
- `tools/prepare-worldcover-detail.mjs`: tracked bounded recipe/pixel/output
  identities in `assets/world/imagery/esa-worldcover-2021/preparation.json`.
  Existing PNGs are checked by encoded SHA, PNG CRC and decoded RGBA SHA;
  missing ones are cooked. Unknown or foreign files/generations are not silently
  overwritten. PNG dependency is exact pngjs7.0.0, MIT, preparation-only.

Permanent sources and generated tiles live in ignored
`assets/world/imagery/esa-worldcover-2021/source/` and `tiles/`, NOT a disposable
cache. Preserve them before worktree archival. The tracked manifest and tools
can reproduce the selected outputs, but ignored files are NOT automatically
delivered by Git or Docker. This command is deliberately separate from normal
prebuild until runtime/distribution is implemented:

```text
npm run prepare:imagery-detail
node tools/cook-worldcover-tile.mjs 46.5 9.5 12
node tools/cook-worldcover-tile.mjs -32.6 -70 12
```

## Executed Evidence

Real anonymous COG metadata/raster reads and cooking succeeded, not only mocks.
Alpine tile12/4312/989 is449041B PNG,1569target pixels have some missing
coverage; source N46E009 is541824578B, only4992584B persisted ranges needed.
Andes tile12/2503/2789 is367879B PNG,49450pixels have some missing coverage.
It crosses longitude-70 and reads BOTH S33W071 and S33W070; persisted ranges
3131170B and4336332B rather than579876456B and578349965B full TIFFs.
Generated PNGs were visually inspected as actual mountain imagery; black
preview holes are PNG transparency, not invented terrain or valid black albedo.

Second cooks returned identical encoded/decoded SHA with zero data GETs for
all three sources (HEAD metadata requests remain). `npm run
prepare:imagery-detail` checks both permanent outputs without recooking.
Raw receipts/preparation output: docs/evidence/worldcover-detail-2026-10-27/.
Receipt files preserve their actual cook-time telemetry; a later added decoded
RGBA hash is pinned independently in preparation.json, not fabricated into
old receipt output.

Codex Anscombe implemented the two pure source/test files and focused follow-up
ERP addressing,13tests; coordinator reviewed them and implemented IO/cooker/
preparation. Agent completed and closed; no paid Cursor retry.22focused tests
pass, covering independent linear interpolation, axes/wrap/poles/coverage,
nodata/alpha, projection/format rejection, exact ranges, cache corruption,
transfer budgets, foreign preparation and decoded pixel identity. Full suite
before the final3preparation tests:1738PASS/15skip/1753total,35.985s.
Final full suite with all preparation tests:1741PASS/15skip/1756total,36.013s.
No runtime source or shared WGSL changed, so no new GPU/Naga or scene-FPS claim.

## Explicit Open Gates

This is a real detailed-source preparation path, NOT completed planet rendering.
Only two selected output tiles are prepared; no whole-world10m pack is claimed.
The ordinary game still consumes NASA500m and ETOPO60arcseconds. No renderer,
shader, collision or native behavior was changed by this checkpoint. Surface
geometry is NOT now10m DEM. No runtime/FPS improvement or new deployment claim.

Next: integrate bounded detailed photo residency/LOD into the SAME planetary
material, preserve NASA parents under nodata and absent regions, and verify
straight/coverage-weighted alpha against the existing GPU mip contract. Avoid
a separate mesh/plane, abrupt rectangular color patches, browser-side TIFF
decoding in the frame loop, or uncontrolled global fetch. Actual S3 range GET
with Origin:https://airengine.tech had no Access-Control-Allow-Origin header;
do not assume direct browser COG access works. Use permanent prepared assets
or a controlled host preparation service, without weakening browser security.

Cross-degree half-texel source sampling currently clamps at the source edge;
neighbor halos/seam quality are NOT accepted. Need geographic source selection,
multi-resolution/whole-view coverage, controlled data distribution, native
consumers and actual ordinary scene images/timing. Original broader goal remains
active. npm audit also reports existing brace-expansion/fast-uri advisories;
the added pngjs package is not in that report. No unrelated audit-fix upgrade.
