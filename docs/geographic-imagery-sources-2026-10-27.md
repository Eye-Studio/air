# Finer Planetary Photograph Sources

## Ground Truth

The existing NASA BMNG asset pack is GLOBAL but its source is approximately
500m, not street-scale photography. Filtering/upsampling cannot invent finer
detail. A finer provider must feed the same planetary surface/LOD addressing,
not create another local floating rectangle. Keep NASA as a fallback where
finer data is absent, cloudy or outside coverage.

## Earth Search And Sentinel-2

[Element84 official README](https://github.com/Element84/earth-search/blob/main/README.md)
describes a free STAC catalog without service guarantees. Public asset HTTPS
URLs need no authentication; requester-pays assets use S3 URLs and need AWS
credentials, so they are not a token-free runtime substitute.
[AWS official dataset](https://registry.opendata.aws/sentinel-2-l2a-cogs/)
identifies public Sentinel-2 cloud-optimized GeoTIFFs and links the source
terms. Do not assume every catalog asset has the same format or access model.

Actual bounded anonymous request to the sentinel-2-l2a items endpoint, bbox
86.8,27.9,87.0,28.1 and October2024, limit1, completed. Actual item
S2A_45RVL_20241028_0_L2A returned public HTTPS RGB/TCI COGs. An anonymous ranged
metadata+8x8 center read of TCI.tif completed2.3s:10980square, RGB8/Deflate,
EPSG32645/UTM45N,10m/-10m spacing,192samples in4..39. Catalog cloud19.24632%:
NOT a cloud-free mosaic or proof that the requested ground point is clear.
Generated evidence: docs/evidence/geographic-sources-2026-10-27/
sentinel-search.json and sentinel-cog-probe.json. No full TIFF or new global
high-resolution pack was downloaded. These files are discovery evidence,
not a renderer implementation or an asset-availability claim.

Next implementation needs deterministic date/coverage selection, pixel-level
cloud/shadow/no-data masks, radiometric/color handling and UTM->planetary ERP
reprojection. Reuse a reviewed projection implementation; do not relabel UTM
coordinates as lat/lon or geographic normals. Preserve provenance/attribution
in permanent cooked assets. Source network work belongs in bounded preparation
or a controlled world-data host, never thousands of fragment requests from
the frame loop. Whole-world10m mosaicking is a substantial data pipeline,
not simply downloading one ready small texture.

## EOX Alternative And Constraints

[EOX official FAQ](https://cloudless.eox.at/documentation/faq) currently permits
embedded commercial use of its2016 CC BY4.0 layer with attribution and fair
use, without uptime guarantees. It distinguishes that vintage from2018+
layers, which require commercial licensing for commercial use. The provider
also restricts standalone raw-dataset redistribution and may throttle bursts.
Do not bulk scrape a public tile service, bypass throttling, or ship a newer
non-commercial layer as an unrestricted game asset. No EOX downloads were
performed. For a self-owned global preparation pipeline, investigate the
underlying open Sentinel sources rather than assuming public map endpoints
authorize unrestricted whole-planet harvesting.
