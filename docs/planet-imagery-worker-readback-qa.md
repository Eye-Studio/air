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

## Standalone browser QA (no production wiring)

Page: `/tests/planet-photo-readback-qa.html` → `tests/planet-photo-readback-qa.mjs`.

Uses real `ImageBitmap` / sRGB `OffscreenCanvas` / `Worker(..., { type:'module' })`
through existing loader conventions (`globalThis.__AIR_PLANET_COMPOSITOR_WORKER_URL__`
when the build define is present, else `import.meta`-relative
`env/browser/planet-detail-compositor-worker.mjs`). Does **not** change settings UI
or default publication.

Cases:

1. **4+8 @ 512 tile** — same representative sRGB opaque + straight-alpha fixtures;
   original `composePlanetDetail` vs `{ workerPixelReadback: true }`; exact
   `Uint8ClampedArray` byte diff; originals must remain extractable afterward.
2. **Cancel** — abort an admitted worker-readback compose; originals remain usable
   and original-path compose still succeeds.

Timing: report `performance.now` compose wall times separately from
`requestAnimationFrame` main-thread gaps. Do **not** treat RAF gaps as GPU time
or FPS.

### Manual acceptance gates

Serve the repo static host so `/tests/planet-photo-readback-qa.html` can import
`../env/browser/*.mjs`. Open the page in a real Chromium browser (manual; this
job does not launch Chrome).

| Gate | Evidence required |
| --- | --- |
| Pixel exact | `cases[0].pixelExact === true`, `mismatchedBytes === 0` |
| Originals intact | fingerprints unchanged after both paths and after cancel |
| Cancel | worker-readback rejects; recover original compose OK |
| Timing labels | compose elapsed ≠ RAF gap fields; no GPU/FPS claim |
| Worker URL | report shows existing module Worker URL / build define |
| Scope | QA-only; production default / settings wiring unchanged |

Record the page JSON report (pass/fail, elapsed, RAF gaps, worker URL). A green
Node mock suite does **not** satisfy these browser gates.

## Evidence

Focused Node mocks in `tests/planet-detail-compositor-host.test.mjs` and
`tests/planet-detail-compositor-port.test.mjs` verify ownership, 4+8 validation,
transfer lease, cancel/failure/partial close, and byte equivalence against the
shared compose executor (source / mock — not browser runtime).

## Open gates (not claimed)

- **Manual browser run OPEN** until `/tests/planet-photo-readback-qa.html` is
  executed on a real browser and the JSON report is recorded.
- **QA-only:** not production-default; no settings UI wiring in this candidate.
- Live Earth-streaming readback time and game FPS are **not** accepted.
- No MetalFX / native / GPU-timestamp claim from this page or from Node tests.
