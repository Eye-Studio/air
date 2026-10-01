# World, Geospatial Data And Celestial Frames

Requirements recorded 2026-10-02: keep existing global day/night Earth imagery;
stream detailed photos and actual terrain when approaching; support GPS and
explicit latitude/longitude; preserve future Earth-Sun orbit and the Moon.
User authorizes pre-downloading large data into persistent project assets.

## Implemented Coordinate Foundation

`engine/world.js` is shared CPU source consumed by browser and Node tools.
Geographic functions need only numeric data, not graphics, Jolt or network.
Native execution of the new functions is NOT yet wired or parity-verified.

```js
const body = { center: { x: 0, y: -6371000, z: 0 }, radius: 6371000 };
const location = { lat: 55.75, lon: 37.62, height: 120 }; // degrees, metres
const position = EngineWorld.latLonToWorld(location, body);
const recovered = EngineWorld.worldToGeodetic(position, body);
const localFrame = EngineWorld.geographicFrame(location, body);
const local = EngineWorld.worldToENU(position, localFrame);
```

- Air body-fixed axes: north +Y, Greenwich +Z, 90E +X. Coordinates are not
  conventional ECEF axis order; adapters must explicitly permute axes.
- Default is the existing spherical radius. `geodeticModel: 'wgs84'` explicitly
  selects a=6378137m, inverse flattening=298.257223563. Forward uses prime
  vertical radius; inverse iterates geodetic latitude and projects the normal
  for stable height near poles. Surface conversion excludes deep-interior
  points (inverse rejects radius below a/2). Do not enable WGS84 on a spherical
  rendered/collision planet without migrating both geometries together.
- Longitude wraps to [-180,180); latitude validates [-90,90]. At exact poles
  longitude is undefined and inverse may return zero. Tile zoom validates0..30;
  Web Mercator clamps latitude to85.05112878, not global polar coverage.
- `gpsCoordinatesToGeodetic(coords)` accepts latitude/longitude/altitude fields,
  preserves absent altitude as null. Positioning then requires an explicit
  altitude or terrain-height fallback, not silent sea-level placement. This
  does not request device location or implement NMEA parsing/navigation UI.
- Height uses metres above the selected reference surface. GPS ellipsoidal
  height and DEM orthometric height are NOT interchangeable: document vertical
  datum and apply a geoid correction when available; never infer it from PNG.
  GeoJSON array order is [longitude,latitude,height], unlike named GPS fields.
- Global CPU positions are f64; subtract the origin before local f32 uploads.
  ENU dot products use east/north/up. At1AU translation tests retain millimetre
  offsets within30micrometres; this does not imply arbitrary-galaxy precision.
  Farther scales need hierarchical/sector anchors, not bigger f32 epsilons.

`tests/geographic-coordinates.test.mjs` verifies axes, sphere/WGS84 round trips,
polar/equatorial radii, GPS unknown height, date-line wrapping, invalid inputs,
small offsets at1AU and translated-center terrain-provider sampling.

## Existing Provider Limits

`engine/google-provider.js` is actually Nextzen/Tilezen, not Google imagery.
Its probe now takes the actual body context; previously it omitted the center.
It downloads one normal tile and one Terrarium tile, samples one elevation
pixel, and exposes a preview. Normal shading is NOT terrain displacement.
The renderer's global UV longitude uses a different atan2 axis order from Air
geographic coordinates. Audit Greenwich/equator/known landmarks before mapping
new tiles; do not rotate old Earth textures speculatively.

## Open Data Choices (Verified 2026-10-02)

- Full geographic relief/bathymetry including polar caps: [NOAA ETOPO 2022](https://www.ncei.noaa.gov/products/etopo-global-relief-model).
  The60arcsecond surface GeoTIFF is the offline global fallback; tiled
  Mercator terrain below cannot fill its polar caps. See `docs/offline-terrain.md`.

- Elevation: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/),
  public `elevation-tiles-prod` bucket without an AWS account. Terrarium PNG
  height=(R*256+G+B/256)-32768m; decode as numeric data, never sRGB colors.
  [Formats](https://github.com/tilezen/joerd/blob/master/docs/formats.md) and
  [region/source attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
  must accompany derived assets. Mixed-source licensing is not blanket public domain.
- Detailed optical photos: [Sentinel-2 COGs](https://registry.opendata.aws/sentinel-2-l2a-cogs/),
  public C1 `e84-earth-search-sentinel-data` and EarthSearch STAC metadata.
  Free/open access does not make these a seamless ready-to-use XYZ mosaic;
  cloud filtering, dates, band selection, reprojection and tile cooking remain.
- Additional global visualization layers: [NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/).
  Ready tiled imagery can supplement global layers; choose actual resolution
  from layer metadata, preserve acknowledgement. Not street-level photo detail.
- WGS84 constants: [EPSG registry](https://epsg.org/crs/wkt/id/9053).

Free data does not promise unlimited service throughput or zero processing/
storage costs. Prefer open sources over reverse-engineering proprietary Google
Earth caches. Do not promise globally free centimetre photography.

## Streaming And Permanent Assets Target

Persistent downloaded/processed data belongs in `assets/world/terrain/`, not
temporary browser cache. Large binaries are ignored by Git; distribute via
an asset pack with manifest, checksums, provenance, attribution and versions.
Ignoring Git does not make these disposable. Keep tooling/contracts in Git.
Download coarse full-coverage levels first; detailed levels by explicit regions
and budgets. Mercator needs separate polar data. Parent tiles remain visible
until child tiles are resident; no black patches on fetch failure.

Target pipeline: geographic quadtree/cube-face addressing -> screen-space
error LOD and prioritized bounded IO -> CPU decode -> local tangent terrain
patches -> shared render geometry and Jolt collider descriptions. Use actual
elevation grids, border samples/seam treatment, stable LOD transitions and
mip/anisotropic imagery filtering. No per-pixel network or planet-sized f32
vertices. Imagery LOD and geometry LOD are related but independent.
Base-sphere intersections must be masked/replaced where displaced geometry is
active, including shadows/reflection rays/collisions. Gameplay must stand on
the same terrain, not an invisible undeformed sphere. Authored lake depressions
compose with terrain height and water datum, not a flat overlay.

This is a target, NOT implemented streaming or relief rendering yet.

## Future Sun, Moon And Orbit

Use stable body IDs, parent/frame IDs, reference ellipsoid/radius, mass and
surface-layer metadata. Maintain body-fixed, body-centered inertial and system
inertial frames with explicit f64 transforms, units and simulation epoch/time
scale. GPS landmarks stay body-fixed when Earth spins or orbits; local physics
and render anchors track a body, not the system origin.
Position and velocity transforms must include frame translation and angular
velocity; do not rotate position but omit coriolis/centrifugal policy in a
rotating physics frame. Decide inertial vs rotating simulation explicitly.
World evaluates ephemeris/spin at simulation time independently of camera/FPS.
Sun lighting derives from relative body positions; eclipse/occlusion includes
Earth and Moon, not a fixed direction or UI time-of-day shortcut.

Start with explicitly labelled analytic orbital elements for game purposes,
then a swappable ephemeris provider if astronomical accuracy is required.
Do not call simplified Kepler motion or the existing fixed sun ephemeris-grade.
No Earth-Sun orbital integration, Moon simulation or ephemeris source is added
by the coordinate foundation. Tests for epoch, spin, body-fixed landmarks,
eclipses and translated/rebased local precision are future acceptance gates.
