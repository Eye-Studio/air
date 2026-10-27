# Regional Fine Imagery Discovery

## Purpose And Boundaries

The actual Alps material sampler/static post gates pass, while a10m texel
occupies approximately11display pixels in the checked view. Do not invent fine
geography with sharpening. Add coordinate-driven regional higher-resolution
sources above the genuine global parents, not another authored floating quad or
hardcoded scene-only texture. This document records discovery, NOT integration.

## Official Source

- Product: https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10
- Terms: https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices
- STACv1: https://docs.geo.admin.ch/download-data/stac-api/overview.html
- API: https://data.geo.admin.ch/api/stac/v1/

Official product describes10cm plains/main valleys,25cm Alps; EPSG:2056,
RGB3x8bit JPEG95 COG,1km source tiles,0.1m and2m delivery variants. A0.1m
delivery grid does not prove0.1m acquisition everywhere. OGD terms allow use,
processing, redistribution and commercial use with source attribution such as
`Federal Office of Topography swisstopo`. Service excessive-use restrictions
remain applicable. Product also identifies third-party Planet material in the
centers of20large lakes; retain that source exception/attribution and review
before publishing such coverage. Do not label all data CC0 or CC-BY4.0.

## Actual Unauthenticated Discovery

GET collection `ch.swisstopo.swissimage-dop10/items` with
`bbox=9.4999,46.4999,9.5001,46.5001&limit=10` returned matching tiles from2019,
2022and2025. Latest tested item `swissimage-dop10_2025_2758-1151` advertises
0.1m and2m assets. No key/account was used. API pagination/version selection,
real coverage geometry and bounded rate/storage policy still require code.

Actual verified COG source:
https://data.geo.admin.ch/ch.swisstopo.swissimage-dop10/swissimage-dop10_2025_2758-1151/swissimage-dop10_2025_2758-1151_0.1_2056.tif

HEAD200/54210911bytes/ETag`"da5d3997f3851dc008bd543383ab44a5-2"`;
independent exact1024byte GET206 in127ms, Content-Range0-1023/54210911.
CloudFront response advertises sourceSHA256
f7295dc524d9a9bbfbe0e663bcbfd1d173d074364c6b0fd36fe38f288dc9983e;
whole54MBsource was NOT downloaded/whole-file-hash verified.

Existing `openVerifiedCogSource` + GeoTIFF actually decoded metadata with
2MiB/32request acquisition budget: origin[2758000,1152000,0],
resolution[0.1,-0.1,0], projected CRS2056, RasterPixelIsArea/metres/RGB3x8bit.
Six square levels10000/5000/2500/1250/625/313. Final metadata read transfers
1024bytes, reuses6144verified source bytes, seven permanent ranges. Initial
discovery timed out after persisting some ranges; separate HEAD/range checks
then succeeded and final discovery reused them. No claim of a permanent HEAD
endpoint defect. Raw source ranges live in ignored permanent
`assets/world/imagery/swissimage/source/`, not disposable cache.

## Next Integration Gates

Use a proper EPSG:2056 transform with declared horizontal accuracy; do not
reinterpret Swiss coordinates as WGS84 or reuse the WorldCover4band16bit decoder.
Source nodata/footprint and projection halos need independent checks. Reproject
in bounded offline/backend preparation to the existing planetary material
contract; retain global imagery outside real provider coverage. No new GPU
world coordinate system, floating terrain mesh, collider or authored island.

Select a genuine source overview for target footprint, preserve provenance,
immutable ETag/SHA and admission/residency budgets. Actual image crop/decode,
world-host discovery/cooking/streaming, ordinary near/far quality, native and
public delivery remain unimplemented. SWISSIMAGE covers Switzerland, not the
whole planet; global source coverage requirement is unchanged.
