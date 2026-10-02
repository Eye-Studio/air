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

## Async Mesh And Browser Host Port

The same geographic mesh generator now serves synchronous offline cooking and
`createGeographicPatchAsync`. It yields height requests rather than maintaining
two geometry algorithms. Sync consumes them immediately; async waits on a shared
sampler. Coordinate solving, triangle order and normal arithmetic are unchanged.
Tests compare bit-identical synthetic meshes at1e12translated anchors. Async
cancellation closes the generator and returns no partially built patch; a pending
sampler or host-yield cannot prevent abort settlement. Default task-level yields
occur each256height requests, per triangle row and each1024normal vertices.
Caller-provided `yieldControl` must actually yield to the host for responsiveness.

`env/browser/terrain-tile-port.js` fetches permanent PNG tiles using an injected
SHA256 lookup, then invokes a numeric decoder. Each encoded response is bounded
to1MiB owned storage/4096chunks, with20second default deadline. All pre-reader
errors cancel response bodies best-effort; cleanup never awaits an uncooperative
cancel callback. Two actual operations may be live across all instances in the
same module realm. Abort returns promptly but stalled underlying operations keep
their slots until terminal, preventing new work from accumulating behind them.
Ports, sampler and mesher still need game activation, LOD seams and atomic GPU/
Jolt replacement. Foundation tests are not browser render/performance acceptance.

`engine/terrain/numeric-png.js` decodes RGB/RGBA8 PNG tiles using numeric filter
reversal0..4 and bounded DecompressionStream deflate (or an injected inflater).
CRC/signature/chunk order/format/decoded size are validated, and colour/gamma
metadata never transforms elevation channels. Only256x256 noninterlaced tiles
are supported. Both encoded and concatenated IDAT are limited to1MiB; output is
exactly the expected scanline size. The injected inflater must honor its output
budget; the decoder rejects an invalid returned size but cannot undo allocations
inside an arbitrary host implementation.

Real installed regional tiles passed SHA256 before default browser-style numeric
decompression, residency and asynchronous geographic meshing at1e12translation.
The resulting positions/normals/indices agree with existing offline cooking
within1e-7. This test uses host Response/DecompressionStream in Node, not an
interactive browser or an executing Jolt/GPU replacement. Current game remains
on its resident patch. PNG source images are terrain heights, NOT photo imagery.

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
