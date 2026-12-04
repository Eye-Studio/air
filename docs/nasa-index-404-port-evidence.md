# NASA imagery index recovery: HTTPS integration witness

On 2026-12-04 the selective main port `e9871c736` passed all 10 focused
`indexed-imagery-pack.test.mjs` tests and the public documentation checks.

Using `createGlobalImageryPack` and `createPlanetImagery` from that checkout,
run the streamer with real HTTPS fetches to airengine.tech and host shims
for JPEG header validation, composition and upload. At latitude 35.68,
longitude 139.69 and height 30 m, substitute one synthetic cached 404 for
the first hash-pinned manifest request and forward subsequent requests.
The streamer reloaded the manifest once, checked the index and JPEG hashes,
then delivered `imagery-window/7/226/38` with coverage `4/4`. There were
eight real HTTPS requests after the synthetic failure, one installed window,
and zero additional requests over 60 updates with the same view.

This verifies the local client against published data, not the JavaScript
currently served by the site. No browser HTTP-cache reproduction, JPEG
pixel decoding, WebGPU mip upload, terrain height rendering, or FPS claim.
