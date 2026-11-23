# Planet Imagery Worker Readback (QA-only candidate)

Isolated opt-in follow-up to completed audit `598cb0ba`. Default publication path
is unchanged: main-thread OffscreenCanvas `getImageData`, then transferable RGBA
snapshots into the existing compositor worker (or cooperative main-thread strip
fallback when `Worker` is absent).

## Opt-in contract

`composePlanetDetail(..., { workerPixelReadback: true })` clones cache residents
with `createImageBitmap(..., { colorSpaceConversion:'none', premultiplyAlpha:'none' })`,
transfers **only** those clones, and never transfers or closes cache originals.
The worker runs the same OffscreenCanvas extraction (`extractImageBitmapPixels`)
then the shared 16-row `composeGeographicImagery` strip math. Bounds remain
**1..4 parents + 0..8 details**, atlas ≤1024.

Clone lease: host closes clones on partial clone / pre-admit failure; after
`postMessage` admission the worker closes every transferred bitmap, including
cancel/failure/partial extract paths. Admitted worker failures propagate with
**no** automatic main-thread readback/compose fallback.

## Evidence

Focused Node mocks in `tests/planet-detail-compositor-host.test.mjs` and
`tests/planet-detail-compositor-port.test.mjs` verify ownership, 4+8 validation,
transfer lease, cancel/failure/partial close, and byte equivalence against the
shared compose executor.

## Open gates (not claimed)

- **QA-only:** not production-default; no settings UI wiring in this candidate.
- Browser color-management / `createImageBitmap` clone fidelity vs main-thread
  `getImageData` is **not** proven here.
- Browser scheduling / live Earth-streaming readback time and FPS are **not**
  accepted. No MetalFX or native runtime claim from compilation or Node tests.
