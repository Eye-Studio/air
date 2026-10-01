# Permanent Offline Terrain Assets

Portable Node CLI to download public Mapzen/Nextzen **Terrarium** elevation
PNG tiles for offline use. These are persistent project assets, not a disposable
cache. This is a data preparation tool only, not renderer integration,
not native/WebGPU parity, and not geometry meshing.

## Source

| Item | Value |
| --- | --- |
| Tile URL | `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` |
| Format | Terrarium PNG (`elevation = R*256 + G + B/256 - 32768` meters) |
| Auth | None (public S3) |
| Attribution | https://github.com/tilezen/joerd/blob/master/docs/attribution.md |
| Projection | Web Mercator |
| Coverage | Latitude clipped to **±85.05112878°** (Mercator pole gap; no polar tiles) |
| Tile size | 256×256 |

Upstream DEM composites under Joerd/Terrarium carry their own open-data
licenses (see the attribution document). Cache copies for local development;
respect upstream terms for redistribution.

## Commands

Dry-run (no network) — lists planned keys and counts:

```bash
node tools/download-terrain.mjs --dry-run
node tools/download-terrain.mjs --dry-run --max-zoom 6 --out assets/world/terrain
```

Global overview cache (zoom **0..6 inclusive** = **5461** tiles). Coordinator
runs the real download; do not start a full pull from an agent worker:

```bash
node tools/download-terrain.mjs --max-zoom 6 --out assets/world/terrain
```

Budget / zoom guards (defaults protect against accidental multi-terabyte pulls):

```bash
node tools/download-terrain.mjs --max-zoom 4 --max-bytes 2147483648 --out assets/world/terrain
node tools/download-terrain.mjs --max-zoom 8 --concurrency 2 --timeout-ms 30000
```

`--max-zoom` is restricted to **0..8**. Default `--max-bytes` is **2 GiB**
(2147483648). Default `--out` is `assets/world/terrain`. Large binaries are
Git-ignored and need separate asset-pack distribution, not re-download per run.
Each HTTP body is capped at **1 MiB** before any write.

Resume is automatic: valid PNGs (signature + IHDR 256x256, chunk CRCs, bounded
IDAT decompression and scanline sizes/filters, plus stored
SHA-256 when present) are skipped; corrupt or mismatched files are deleted and
redownloaded. Manifest: `assets/world/terrain/manifest.json`. Checkpoints every
32 processed tiles. Different source in the same directory is rejected.
Resuming an existing higher-zoom pack revalidates/resumes its entire level range,
even when the new requested zoom is lower; use another directory for a smaller
independent pack. This prevents false completion of unchecked higher levels.

## Coarse ground spacing

For near-surface regions use `tools/download-terrain-region.mjs`, not a global
high-zoom pull. It preloads at most81 tiles (radius0..4), zoom0..15, default
100MiB budget, sequential bounded requests, full PNG validation/checksums and
resumable region.json. Longitude neighbors wrap across the date line. Separate
region/source definitions require separate output directories.

```text
node tools/download-terrain-region.mjs --lat 23 --lon 0 --zoom 14 --out assets/world/terrain/regions/earth-spawn
node --test tests/terrain-region.test.mjs
```

Actual Earth-spawn region downloaded9tiles690194bytes. At23N/z14 the nominal
pixel sampling interval is about8.8m; source elevation accuracy/resolution is
NOT guaranteed8.8m and may be overzoomed. Eight regional tests verify planning,
date-line wrapping, resume, source identity, malformed manifests, tampering,
cached byte budgets and explicit budget/HTTP failure.
The regional directory can be passed as the terrain cooker's source-dir.

At zoom 6, equatorial ground sample spacing is about **2446 m** per pixel
(`Earth circumference / (256 × 2^6)`). This is an overview scale only — not a
detailed terrain mesh or collision resolution claim.

| maxZoom | tile count (0..z) |
| --- | --- |
| 0 | 1 |
| 1 | 5 |
| 2 | 21 |
| 3 | 85 |
| 4 | 341 |
| 5 | 1365 |
| 6 | **5461** |
| 7 | 21845 |
| 8 | 87381 |

## Behavior / limits

- Concurrent requests: sequential or at most **4**.
- Finite retries (2 attempts); polite per-request timeout (default 30 s).
- Atomic write via `*.tmp` rename; HTTP errors / 404 never marked `ok`.
- Budget overflow → nonzero exit (`2`), `status: budget-exceeded`, resumable.
- Incomplete downloads → exit `1`, resumable manifest.
- Importing `tools/download-terrain.mjs` does not start a download.

## Tests

```bash
node --test tests/terrain-download.test.mjs
```

Tests use tempdirs, injectable `fetch`, and a local mock HTTP server — no live
S3 fetches.

## Out of scope

Native/browser terrain rendering, Jolt heightfields, mip streaming, MetalFX,
and platform parity are separate work. This document only covers the offline
asset preparation CLI. Complete PNG validation/checkpoints/asset default were
added by coordinator after review of Cursor terrain-cache-20261002-9d5dd316.

## Polar And Bathymetry Baseline

Terrarium Mercator tiles exclude polar caps. A separate complete geographic
baseline is [NOAA ETOPO 2022](https://www.ncei.noaa.gov/products/etopo-global-relief-model)
at60arcseconds (about1.85km at equator):
`global/ETOPO_2022_v1_60s_N90W180_surface.tif`,465969062bytes.
It contains surface topography/bathymetry and ice-surface heights, not detailed
street-scale data. Source:
https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/
Use the NOAA citation/metadata and retain vertical datum; decoding/meshing is
not currently implemented. File transfer size/hash does not validate elevations.

## Download Evidence, 2026-10-02

- Actual5461/5461 Terrarium files,302950227bytes; repeat run completed without
  fetching valid files. Manifest includes per-tile SHA256 and source attribution;
  upstream ATTRIBUTION.md downloaded alongside data.
- ETOPO GeoTIFF465969062bytes, HTTP transfer complete, SHA256
  `9d27d4b8ea8e76977e2988bca667d7c8fa68b927355feffcddd6b4875a7fd08e`.
  Local global/provenance.json preserves origin and citation. Not decoded yet.
- Cursor implemented downloader; independent Cursor review found a smaller-zoom
  resume falsely marking a higher-level pack complete. Coordinator corrected
  the planning range and added a regression. Neither worker accepted rendering.
- Final working-tree verification:191/191 JS tests,18focused geo/download tests,
  web production build, shader assembly checks. Windows configured runner
  passed default/feature-off native checks and7adapter unit tests. No graphics
  runtime acceptance of detailed terrain or native geospatial execution.
