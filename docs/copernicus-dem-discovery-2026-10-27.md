# Finer DEM Source Discovery

Research performed while release40466452787 builds; this does NOT change its
frozen sourcea80c8b4d or claim fine-DEM integration/public availability.

## Official Source And Limits

[AWS dataset registry](https://registry.opendata.aws/copernicus-dem/) lists
anonymous public COG access for GLO-30 Public/GLO-90. GLO-30 has coverage gaps;
GLO-90 is the broader fallback. This is a DSM including surface objects, not
automatically a bare-ground model. It has its own licence, not WorldCover's
CC-BY policy. Licence/redistribution/attribution and vertical datum need an
explicit review before shipping a new cooked pack.

[Provider readme](https://copernicus-dem-30m.s3.amazonaws.com/readme.html)
describes degree tiles, removed shared edges and latitude-dependent widths.
Do not assume square source grids, equate filename tag10 with10metres, or turn
a missing tile into a fabricated mountain/zero-height land surface. A real
available-source index and coarse-parent fallback are required.

## Executed Anonymous Range Probes

Used current openVerifiedCogSource +GeoTIFF.fromSource,30s deadline,8MiB and
32request caps, real immutable range persistence. Only two8x8 windows read;
whole TIFFs were NOT downloaded. Permanent sources/ranges are retained under
ignored assets/world/terrain/copernicus-dem-30m/source/{N46E009,N55E037}/.
These are not disposable caches; preserve them before worktree archival.

Evidence docs/evidence/copernicus-dem-2026-10-27/:
- N46E009:3600x3600, origin9/47, posting1/3600degree,Float32/32bit/sampleFormat3,
  PixelIsPoint2/EPSG4326,4levels,nodata absent. Window1800,1800..1808,1808 gives
  64heights2434.156..2610.813m.7requests/2488236B versus42078066B source.
- N55E037:2400x3600, origin37/56, longitude posting1/2400degree vs latitude
  1/3600degree. Same point raster/float format,4levels,nodata absent. Window
  1488,900..1496,908 gives64heights120..139.476m.6requests/2762634B versus
  30719198B source. High-latitude non-square geometry is actually observed.

Critical implementation consequence: these samples are point locations at the
reported origin. Do NOT reuse WorldCover PixelIsArea's minus-half-pixel sampler.
Geokeys prove horizontal WGS84 only here; they do not prove vertical datum or
that Air's declared spherical body has become an ellipsoid.

Next: pure source/address/raster contracts +licensed provenance, bounded finer
height cooking with explicit missing coverage/halo rules, then shared CPU/Jolt/
GPU height-field descriptor and certified root/gradient bounds. New heights
must replace the covered radial field, NEVER add a floating plane. Adaptive
posting/precision/LOD/performance/native tests remain required before enabling.
