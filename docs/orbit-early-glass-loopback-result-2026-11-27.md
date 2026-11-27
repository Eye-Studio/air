# Orbit early glass loopback — internal milestone receipt (2026-11-27)

**INTERNAL only.** No public feature, setting, or production behavior shipped. **Single** docs deliverable in this batch — **no** other repo edits, workers, commit, deploy, build, or native acceptance.

## Authoritative implementation (read-only)

| Item | Value |
| --- | --- |
| Tree | `D:/AirMoscowMainQA` @ **`9fb419025d23467c14f546bac111a5bb40761ade`** |
| Guards | `env/browser/app.js` — `shouldUseOrbitGlassEarlyPreview`, HUD via `updateOrbitGlassEarlyPreview` |
| Dispatch | `rhi/webgpu.js` — `createWebGPURHI({ orbitGlassEarlyPreview })`, `resolveOrbitGlassEarlyPreviewDispatch`, `getOrbitGlassEarlyPreviewStatus` |

## Default-off and guard scope

| Gate | Rule |
| --- | --- |
| Default | **`orbitGlassEarlyPreview` off** unless URL + host gates pass |
| URL | Exactly **one** `orbitGlassEarlyPreview=1` query value |
| Host | **`localhost`**, **`127.0.0.1`**, or **`[::1]`** only |
| Scene | **`scene=orbit`** (operator: click **Orbit**) |
| Exclusions | No `water`, forced full primary transmission, **precision QA** view, stereo, compare, `forceGlossy`, `forceIndirect` |
| RHI create | Preview **throws** unless dry orbital primary: **`primaryWater` false**, **`primaryTransmission` true**, **`orbitalGeometry` true** |
| Runtime | Per-frame early dispatch while specular graph still compiling; status cleared when inactive |

Loopback QA session flags: `scene=orbit&framePerf=1&progressiveCore=1&orbitGlassEarlyPreview=1`.

## WebGPU session (2026-11-27)

| Stage | Observation |
| --- | --- |
| Boot order | **Canonical preview** appeared **before** final glass; **opaque** ball earlier in progressive chronology |
| Early glass HUD | After **`glassCompose`**, HUD showed **early glass active** with **`specularLighting` ~2.9 s** prep |
| Tube view | **Ribs** and **stars** visible through tube at **199.9 km** spawn height |
| Early timing | **640×360** internal; GPU **median 21.95 ms**, **p95 22.09 ms** (rolling **120**, `framePerf=1`) |
| Character | **Daylight** + **third person** with early label still on at **`specularSolarLighting` ~159.9 s** (sim time briefly accelerated, then **×1**) |
| After canonical ready | Early label **cleared**; **suit** and **tube** still visible; **console warn/error empty** |
| Late timing | **750×360**; GPU **p50 35.32 ms**, **p95 36.12 ms** — **not** a paired FPS A/B (different **sim time** and **resolution** vs early sample) |

## Automated checks

| Check | Result |
| --- | --- |
| `orbit-glass-early-preview-loopback.test.mjs` | **Not passed** — legacy fixture **brittle** (splice/regex); replacement **empty-window** harness **cannot load** RHI dependencies → **excluded** from this receipt |
| Full `npm run build` / prod | **Not run** |

## Explicit non-claims

| Item | Status |
| --- | --- |
| Shipped user-facing toggle or prod default | **None** — localhost URL opt-in only |
| Visual parity vs full specular glass | **Not claimed** |
| Cold-compile or prep budget savings | **Not claimed** |
| Native / wgpu acceptance | **Not claimed** |
| Matched early vs canonical GPU comparison | **Not claimed** (dimensions and timeline differ) |