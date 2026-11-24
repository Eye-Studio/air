# Imagery seam QA harness (2026-11-24)

## Verdict

**CPU/static seam harness EXTENDED.** Explicit `?seam=1` + `stage-planet-imagery-qa.mjs --seam`
pin real licensed WorldCover tiles at lat `46.5`, lon `9.0`↔`9.02`, height `3000`.
Old defaults unchanged.

**Headless Dawn RTX ordinary streamed-path PASS** (`tools/imagery-seam-dawn-gpu.mjs`):
`createStreamedDetailPack`, real pinned PNGs, file-only unavailable z13, prepared
atlas coverageMask 15 both poses, 1 stream request, 0 stream publishes, GPU 0/0/0.
Prior catalog-only PASS preserved separately. **Not shipped browser visual/FPS.**

## Defaults preserved

| Mode | Launch | Behavior |
| --- | --- | --- |
| default | `node tools/stage-planet-imagery-qa.mjs` then `/tests/planet-detail-sampling-gpu.html` | 46.5/9.5/4500 single update (unchanged) |
| regional | `?regional=1` | Swiss regional fixture (unchanged) |
| globalProgressive | `?globalProgressive=1` | Himalaya recovery fixture (unchanged) |
| **seam** | `--seam` + `?seam=1` | west→east stateful crossing @ h3000 |
| **seam Dawn** | `node tools/imagery-seam-dawn-gpu.mjs <dawn-index.js> <out>` | headless host+GPU sample |

## CPU/static checks

```text
node tools/stage-planet-imagery-qa.mjs --seam
→ PASS seam-cpu-static; stagedFiles 30; revision d7cd7acb9…; dirty false
```

| Field | Pinned value |
| --- | --- |
| Sticky NASA parent | `imagery-window/7/133/30` |
| West detail | `planet-detail-window/10/4300/989/imagery-window/7/133/30` |
| East detail | `planet-detail-window/10/4301/989/imagery-window/7/133/30` |
| `tiles/9/538/123.png` | 633685 B / SHA256 `3edcc11de3e2415f4bccaf823130a3407b8c6a0c2c261007e8d3ede8759f7b71` |
| `tiles/9/538/124.png` | 588270 B / SHA256 `11309ea47de8031a9633d1c686c97d448c8e120bf3966a66ffddba82379397c4` |

## Prior catalog-only Dawn (provenance preserved — do not conflate)

```text
node tools/imagery-seam-dawn-gpu.mjs <dawn> D:/AirRun/imagery-seam-dawn-gpu-20261124c
→ owner exit 0 / 864ms; detailVariant=createPlanetDetailPack; PASS
```

| Gate | Result |
| --- | --- |
| Variant | `createPlanetDetailPack` (catalog workaround) |
| Retained west across east | yes — `…/10/4300/989/…` |
| coverageMask | 15/15 |
| GPU | maxLinearError ≈ 0.00117; shader/validation/uncaptured **0/0/0** |

## Headless Dawn RTX — ordinary `createStreamedDetailPack` (this run)

```text
node tools/imagery-seam-dawn-gpu.mjs <dawn-node-062 webgpu/index.js> D:/AirRun/imagery-seam-dawn-gpu-streamed-20261124
→ owner exit 0 / 1277ms; detailVariant=createStreamedDetailPack; PASS
```

| Gate | Result |
| --- | --- |
| Adapter | nvidia-geforce-rtx-3060-ti Ampere; `isFallbackAdapter=false` |
| Variant | **`createStreamedDetailPack`** |
| Host | file-only; `/world-data/…/worldcover-annual-v3` → **404** |
| Stream attempts | **1** — `…/tiles/13/8601/1979.json`; pack `unavailable=true` |
| Wrong `stream/…` publish | **0** |
| afterWest | `…/10/4300/989/…/await-stream`; coverageMask **15** |
| afterEast | `…/10/4301/989/…` (east prepared); coverageMask **15** |
| retainedWestAcrossEast | **false** after unavailable (streamed→prepared source-identity; east covering prepared installs) |
| GPU samples | 64 pts / 192 ch; maxLinearError ≈ 0.00117 |
| Shader / validation / uncaptured | **0 / 0 / 0** |
| Raw | `D:/AirRun/imagery-seam-dawn-gpu-streamed-20261124/` |

### Remaining browser upload limitation

Node lacks `createImageBitmap` / `OffscreenCanvas` / `ImageData`. Production
`updateSurfaceImagery` needs `copyExternalImageToTexture(sample.image)`; Dawn
rejects raw `Uint8Array`. Probe uses pngjs/jpeg-js + `writeTexture` of the
host-composed 1024² atlas (mip0 only). **OPEN:** ImageBitmap (or equivalent)
under Node for unchanged `copyExternalImageToTexture` + lab mipgen.

## Runtime gates

| Gate | Result |
| --- | --- |
| `--seam` CPU pins | PASS (prior) |
| Catalog Dawn `…20261124c` | PASS — preserved |
| Streamed Dawn ordinary path | **PASS** (this run) |
| Node `copyExternalImageToTexture` | **OPEN** — no ImageBitmap/canvas |
| Browser tab / visual / FPS | **not run — OPEN** |
| Server / HTTPS / install / deploy | not run — forbidden |
| Shipped ordinary-scene equivalence | **not claimed** |

## Affected files

- `tools/imagery-seam-dawn-gpu.mjs` — ordinary streamed Dawn seam probe
- `docs/imagery-seam-qa-stage.md` — this report
