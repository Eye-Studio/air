# Persistent Model Bytes And Forest Atlas

## Implementation

`engine/assets/static-byte-loader.mjs` provides an optional browser CacheStorage
owner (`air-static-bytes-v1`) for same-origin `/assets/` decoded bytes. Limits:
64 MiB per entry, 128 MiB total, 24 entries; oldest stored entries are evicted.
Every hit is revalidated using ETag and/or Last-Modified. A 304 reuses stored
bytes; a successful replacement removes superseded bytes. Network/HTTP errors
do not silently serve stale content. Missing storage, private-mode restrictions,
quota failures and cache corruption fall back to network. Custom headers and
non-default credentials bypass the public byte cache.

`engine/character/index.js` uses the owner for FBX model and animation downloads,
then calls FBXLoader.parse. LoadingManager resolution/lifecycle, request headers,
credentials and texture resource paths are retained. document.baseURI handles
the game's root asset base under `/ground/`. Parsing, skinning and GPU upload
still run; this is not a GPU/model-processing cache or native disk cache.
Other static consumers can adopt this loader, but are not all migrated here.
Browsers may evict CacheStorage; persistence is not guaranteed offline storage.

`rhi/webgpu-textures.js` falls back from unsupported SVG createImageBitmap to
Image + bounded canvas rasterization, retaining abort/deadline and close cleanup.
Rigid atlases in `rhi/webgpu.js` are required: HTTP/decode errors now preserve
their cause instead of collapsing into a generic missing-atlas error. The
forest palette is a valid 128x16 SVG served as image/svg+xml. SVG portability
is a suspected cause of the Mac report, not a reproduced Mac diagnosis.

## Verification And Limits

PNG follow-up: `engine/assets/browser-static-assets.mjs` now owns ONE shared
budget for model/animation bytes, explicit suit color/normal/metal/roughness
textures, and common WebGPU bitmap loads via EngineStaticAssets.loadBlob.
Blob MIME is inferred for PNG/JPEG/WebP/SVG/GIF; URL is revoked after Three image
load resolves, including failures. Texture color spaces/flipY are unchanged.
RHI deadlines/cancellation forward through cache fetch/body work; canceled body
results are not published. Focused28tests pass, independent review clear.
Eager global character/suit loads still lack scene cancellation, and per-tab
mutation serialization does not provide a cross-tab atomic storage budget.

Focused tests: static-byte-loader, character-static-byte-integration and
bitmap-load-lifecycle: 26 pass, zero failures. Covers 304/update, decoded gzip,
limits, storage failure, variants, loader compatibility, SVG fallback/abort and
required error propagation. Independent read-only review found no further
issues. Final full Node suite: 5980 tests, 5942 pass, 38 skipped, zero failures
in 137.150 seconds (`.forest-cache-current-node-20261109.log`, session84726 exit0).
All Pro passes assembled (`.forest-cache-pass-validation-20261109.log`); this
does not establish GPU shader compilation or execution. Build receipt follows
in the agent handoff: build96350 exit0,183.1s, app.12ab57fe08.js and
character.2992f0436a.js. Trusted local HTTPS4173 returned200 for ground HTML,
both root bundles and forest SVG. This is host serving evidence, not a browser
CacheStorage execution measurement.
No ordinary browser/GPU image, Mac forest recovery, or FPS acceptance claimed.
User has confirmed the preceding Global relief deadline fix loads on Mac.
