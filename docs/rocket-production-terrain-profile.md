# Production Rocket pad terrain profile (2026-11-18)

## Findings

1. **airengine.tech rev `4ad0fff26c0a7565f15286c56e26bc0c8945f40c`** (dirty=false) matches requested `4ad0fff26`. Owned Chrome CDP `48871`, visible focused window, method3 untouched (Analytic). Exact-cache doc: extended 32768-step RHI gain is **not** production truncated-pass speedup (`docs/exact-terrain-cache-full-rhi-2026-11-16.md`).
2. **First real scene frame** (~11.8s): PREVIEW GBuffer; CPU **193.6ms** (n=1) with physics **181.1ms**; GPU timestamp ring **n=0** (async pending); HUD ~16.9 FPS. Terrain DEM active / collider `jolt-geographic-terrain-mesh`; `photos=parent`.
3. **Steady core-pass window** (~136.6s wall, boot 100% phase24/24): GPU **med 11.47 / P95 13.45ms** (n=120); CPU **0.80 / 0.90ms**; RAF/scene **11.5 / ~15.1ms**; HUD ~89 FPS. Pass medians: `pro-trace` 4.65, `direct-tiled` 2.95, `pro-atmosphere` 2.82, `pro-output` 0.85 (no Specular leaf in window).
4. **Terrain ownership / scale / imagery:** `reliefCurrent=single-point-v3`, `reliefRequested=point-pair-v3-v4`, `reliefState=queued` (not ready). Render **632×352** / display **1264×705** / **pixelScale=2**. Google terrain-provider **off**; steady `photos=idle/0.0s`; CPU terrain **0.10ms**, imagery **0.00ms** (n=120).
5. **No independent terrain vs imagery shipped toggles** (only `enableGoogleTerrainProvider` + `pixelScale`); ablation costs **cannot be isolated**; no before/after arms run.

Raw: `%TEMP%/rocket-production-terrain-profile-2026-11-18/results/` (`summary.json`, `first-scene.json`, `core-ready-steady.json`, `frame-first-scene.png`, `frame-core-ready-steady.png`). Owned Chrome cleaned.

## Evidence classes

| Class | Status |
| --- | --- |
| Source / production revision | PASS (`build-info.json`) |
| Compile / Naga / build | not run (forbidden) |
| GPU runtime timestamps | PASS steady n=120; first-frame GPU empty |
| Visual | PASS PNG captures (preview vs lit) |
| Measured perf acceptance / 3FPS close | **OPEN** |

## Unresolved gates

- `point-pair-v3-v4` remains **queued**; final relief-ready cohort not observed.
- Optional shader queue still showed `trace` during steady capture; Specular absent from pass set.
- Terrain/imagery GPU isolation unavailable without independent shipped toggles.
- Presentation/HUD FPS ≠ accepted ordinary full-display/gameplay FPS; motion/startup 3FPS complaint not closed.
- `EngineSceneDiagnostics` export unavailable on this CDP path (`renderer` null).
