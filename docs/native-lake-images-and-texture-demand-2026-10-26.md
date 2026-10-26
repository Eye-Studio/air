# Authored Lake Images And Explicit Texture Demand

## Captures

`native/src/gfx/lake_capture_gpu_tests.rs` adds the explicit ignored
`native_lake_capture_gpu` test. It uses the actual authored Lake geometry,
terrain and water packets, real day/night assets (resolution cap1024), the
production WorldWater graph with all Reflections stages, and the shared native
blit/display transfer. No shader or wave implementation is replaced. The player
is omitted from this headless diagnostic; it is not an ordinary gameplay capture.

Three fixed camera views over water at35% of radius from island center: low
surface view, downward bottom view, underwater view toward the Snell window.
Eye and packet origins remain f64 until ordinary per-view rebasing. Time12.5s,
FOV60,161x121 pixels, AA/aperture/glow/lens ghosts disabled. Default sunlight,
atmosphere and clouds remain enabled. Weather0.15/4m/s and1/12m/s; normal image,
existing terminal-status diagnostic1, launch-side diagnostic2:18 total images.
These are frozen images, not temporal animation or FPS evidence.

Execute with AIR_GPU_BACKEND=dx12, AIR_DXC_DIRECTORY pointing at the Windows SDK,
AIR_LAKE_CAPTURE_DIR set to an explicit output directory, then:

```text
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt native_lake_capture_gpu -- --ignored --nocapture
```

Final DX12 RTX3060Ti capture PASS44.56s, no GPU validation errors, every HDR
pixel finite. Log `.air-agents/native-lake-natural-dx12.log`, all18 images in
`.air-agents/lake-natural-dx12/`. Three reviewed max-storm normal captures are
tracked in `docs/evidence/native-lake-2026-10-26/`.

Visual observations: surface displacement/wave silhouette is visible; bottom
is visible through the water but almost uniform; underwater view shows sky
through the refracting surface with the rest dominated by underwater bottom.
No blanket opaque plane or full underwater blackout reproduced in these views.
No caustics, breaking shoreline foam/spray or detailed bottom material is
established. Primary non-HIT collapse/secondary exhaustion remain separate
unresolved source limitations, not automatically the cause of these images.

## Diagnostic Guardrails And Refactor

The first capture harness incorrectly drew3vertices with the shared6vertex
fullscreen quad, covering half the image. Harness now uses the actual native
draw0..6 and checks every transport pixel with positive radiance is covered by
nonblack presentation. This was a test harness defect, not a native game defect.

The initial material request also used reversed positional booleans, selecting
Lab assets instead of world assets and showing the checker fallback. Final
capture explicitly requires actual nontrivial day/night textures and disabled
Lab floor. Do not accept initial checker/half-image captures as game evidence.

To remove that API trap, `native/src/gfx/textures.rs` now takes
`SceneTextureRequirements` rather than adjacent world/lab booleans. Named
WORLD/LAB/CHARACTER_ONLY/ALL requests and explicit profile-derived fields are
used by actual warmup, probes and GPU tests. Requirements remain pure RHI asset
data; texture decoding does not import game scenes or shader profiles. Asset
paths, decoding, capacities, filtering and production selections are unchanged.

New CPU regression loads actual assets for WORLD/LAB/CHARACTER_ONLY and verifies
both requested families and omitted1x1 placeholders, character texture and mip
demand. Initial native suite88PASS19ignored, no failures (9.52s). After authored
physics integration,91PASS19ignored; all-target CheckOnly and BuildOnly PASS. No web
runtime, native water shader or image-quality setting was changed by this work.
