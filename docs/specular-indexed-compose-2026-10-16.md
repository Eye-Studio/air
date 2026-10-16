# Indexed Specular Compose

## Source Contract

`shaders/webgpu/ray-specular-transport-builder.js` derives indexed reflection
and mix helpers from the unchanged value oracle. The helper-closure selector
includes them only in read-only Compose. It avoids passing the complete1024B
continuation or loading complete parent/leaf values. Keep weights, attenuation,
mix order, storage/tile bounds, ABI, dispatch depth and image quality unchanged.
Only the compose shader changes; no scene or pipeline scheduling changes.

`tests/specular-indexed-compose.test.mjs` reconstructs both complete original
functions byte-for-byte and checks read-only/tiled entry bounds and helper scope.
The helper-projection regression replaces the entire indexed helper block by
the old value helpers before checking the unchanged pinned shader hashes.

## Evidence And Boundaries

Clean source suite1078PASS/0FAIL/1SKIP; web build and Pro assembly PASS.
Actual Vulkan/RTX3060Ti numeric247cases/21tiles/15360B scratch passed normal
and NaN-color poison. Omitted-lighting negative failed case0/error0.063000008
against unchanged0.000003855 tolerance. Primary diagnostic generator consumed
this clean graph via graphOverride/sourceOverride. Final clean-v4 fixture used
the primary opaque-only geometry stub with exactly its absent surfaceId write
removed after checking clean Hit layout. This is composition arithmetic, NOT
clean world-water geometry acceptance. v1 absent surfaceId, v2 missing waterUp,
v3 missing waterWaveSample diagnostic construction failures are retained.

Primary implementation of the same indexed helper had default-Jolt/Naga build,
19focused/full4545PASS0FAIL48SKIP,247actual GPU normal/poison/onepixel positives
and negative, independent Codex Plato source/fixture review without findings.
Primary full-scene archive `.air-agents/specular-indexed-scene-20261016`:
Lab/Vulkan3060Ti,640x360,240frames/120measured,shadowsOn/method3,defaultJolt.
ABBA Compose median1.375616/.242368/.239904/1.385216ms;
whole24.305664/16.333824/15.846400/22.824960ms. Actual compute-pass timestamps,
hidden diagnostic/readback overhead, NOT ordinary gameplay FPS. Other stages
also varied; no causal whole-frame or100FPS claim. All rawHDR/Direct exact.
B1post/PNG exact; B2post16/921600components differ/PNGexact;
A2post387components differ/PNGdiff. Candidate image viewed.

Primary/native binary results do not establish clean full-scene/browser/M4
acceptance. This is a source-branch checkpoint, NOT main/site deployment.
