# Terrain Streaming Foundation

This is work toward geographic runtime streaming, not a delivered whole-planet
renderer. Current game still activates one finite Earth-spawn cooked patch.

## Bounded Numeric Tile Residency

`engine/terrain/tile-residency.js` is shared CPU source with an injected host
`loadTile({z,x,y,signal})`. Hosts must return decoded numeric Terrarium RGB/RGBA
bytes, not colour-managed canvas pixels. Network/read/decode byte limits belong
to the host as well; the cache cannot limit allocations made inside that port.

`create({loadTile,maxBytes,concurrency,maxPending,maxSubscribers})` defaults to4MiB
resident bytes,2active loads,64pending distinct keys and256total subscribers.
`get` deduplicates requests;
subscriber cancellation aborts the host only when the last subscriber leaves.
LRU evicts resident tiles by exact owned byte size. A copied tight allocation
prevents a small typed-array view from retaining an arbitrarily large buffer.
Returned tile bytes are read-only by caller contract (typed arrays are mutable).
Concurrent decode and caller-retained results are not counted as resident bytes.

`clear` aborts queued/active generations; late results cannot replace a newer
request of the same key. A host ignoring abort keeps its actual concurrency slot
until terminal, rather than permitting unlimited overlapping loads. `dispose`
permanently rejects new work. Errors are observable and retryable, never zero DEM.

Twelve tests cover ownership (including Node Buffer and cross-realm arrays), LRU,
coalescing, independent cancellation, stale
generations, queue/concurrency limits, retries, malformed inputs and disposal.
No renderer, Jolt replacement or photo-tile runtime is activated by this module.

## Geographic Sampling

`engine/terrain/terrarium-sampler.js` injects `getTile`, uses half-pixel bilinear
sampling, deduplicates corner tiles and wraps longitude across the date line.
Mercator border samples requiring nonzero-weight unavailable pixels fail
explicitly, including inside the outer half-pixel band; pixel centers within
1e-8pixel round-trip tolerance are snapped, zero-weight neighbors are not loaded.
This is not polar coverage. Input values are
strict finite numbers. Zoom0..15 is supported; source quality is independent of
zoom. Returned heights retain source datum, not ellipsoidal GPS height.

Ten synthetic sampler tests cover analytic heights, seams, date line, invalid
data and cancellation. One additional real-asset integration test verifies
installed regional PNG SHA256, numeric decoding, agreement with the existing
cooker, repeat-sample residency and byte budget. All23affected tests pass on
the installed pack; when absent, the real-asset test explicitly skips.
This proves data consumption, not camera-driven meshing or render/collision
atomic residency. Next wiring needs a bounded host PNG decoder, patch scheduler,
seam/LOD transitions and synchronized Jolt/GPU replacement before activation.

## Verified Global Asset Metadata

Independent read-only inspection found the installed ETOPO2022 60arcsecond TIFF:
465969062bytes, little-endian classic TIFF,21600x10800, float32,256x256tiles,
Deflate compression8 and floating-point predictor3. Metadata-only inspection
read544bytes; neither whole-file rehash nor elevation decoding was performed.
PixelIsArea centers start at lon-179.9916667/lat89.9916667, spacing1/60degree;
NoData-99999, WGS84 geographic coordinates and EGM2008 heights.

It needs a bounded range-reader, predictor3 decoder and pure geographic sampler.
The dataset has no samples exactly at either pole. A deterministic continuous
polar-cap policy and longitude seam tests are required before polar geometry.
ETOPO geoid-referenced heights are not ellipsoidal GPS heights. Keep an explicit
authored spherical radial-offset policy until actual geoid conversion exists.
Do not blend Terrarium mixed datum with ETOPO silently or claim download means
runtime terrain delivery.
