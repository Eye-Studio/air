# Exact Dry Glass Indexed Storage

## Change

`compactOpaqueGlassTransport` in the shared
`shaders/webgpu/ray-glass-transport-builder.js` no longer copies the entire
GlassStagePixel base into a function-local value in Expand/Local/Solar entries.
It loads legCount once and indexes only the needed leg from storage. All other
functions, optics, ray resolution, shading, atmosphere and accumulation order
remain unchanged. Scratch remains1104B/pixel with the same bindings, stage order
and Z3 dispatch. This is not LOD, reduced ray count or disabled reflections.

Explicit full-struct shader loads are removed; register pressure/private spills
are a possible explanation, NOT proven by hardware counters. No Nsight counter
access, driver or security setting was changed.

## Independent Source Gate

`tests/glass-dry-indexed-storage.test.mjs` reconstructs the preceding builder
using only the tiny reverse edit and pins its normalized SHA256 to the reviewed
c2160be0 source. No runtime Git/history dependency. Separate VM builders verify
pruned and unpruned dry/default-wet/explicit-wet graphs: entire metadata/ABI and
all non-target bytes/functions unchanged, exact entry-only changes, wet bytes
identical. Sky-stage dry guard assertion follows the same scalar count.

## Actual Full Graph A/B/A

The fixed authored full Orbit fixture from
`docs/native-orbit-fixed-frame-2026-11-06.md` was executed serially without other
heavy work. Each arm includes real global relief, textures, astronaut pose/BVH,
all default demanded reflections, atmosphere and character composition. Each of
16timed draws (after4initial warmups and16continuous reheats per sample) poisons
and validates all primary+HDR outputs. No variant uses presentation FPS or sums
of component medians.

The original compiled test EXE was copied before edits and reused for BOTH
controls, with the original embedded WGSL; not rebuilt against candidate source.
Baseline EXE SHA256
`cc63c7299a9ff0f67e10ebc7c43facdb260046b56599b6f811692a7349083abc`.
Candidate EXE SHA256
`2df55c710e076c61c159db3bd202d40cdf7a9d79e849c06c61f31772c05e5d32`.

Actual RTX3060Ti, same640x400/time12.5/input packets:

| Backend | Before ms | Candidate ms | After ms | Gain Against Both |
| --- | ---: | ---: | ---: | ---: |
| Vulkan621.14 | 18.488832 | 17.010688 | 18.646528 | 7.99% / 8.77% |
| DX12/DXC32.0.16.2114 | 15.998464 | 15.442432 | 16.123904 | 3.48% / 4.23% |

Control median drift0.85%/0.78%, respectively. All per-backend HDR, four primary,
uniform, character-uniform, shadow-BVH, source and relief-payload hashes agree
across all THREE arms; ring coverage249639pixels. Same-backend HDR references
remain819758ae...ae9d (Vulkan),4df19094...e7b9 (DX12). Complete identities and all
raw samples are retained in `docs/evidence/glass-indexed-storage-20261106/`.
This is bounded fixed-workload GPU cost, NOT browser/M4/mobile/whole-game FPS or
cold shader-compile acceptance. Vulkan optional-layer and DX12 downlevel warning
records remain visible; no matched test validation failure or device loss.

## Verification And Delivery

Full Node3058passed/38skipped/0failed90.741s. Shared-pass assembly check passed;
assembly alone is not GPU compilation. Native generated modules and actual GPU
execution above cover the changed dry bank. Native check/build/window and web
release delivery are recorded below when completed, not inferred from this test.

Final native library209PASS/29ignored/0FAIL18.58s; all-targets check12.66sPASS,
ordinary app build7.74sPASS. Windowed Vulkan app menu->Orbit base+Reflections
ready, actual character/tube/atmosphere image inspected, menu->Lab ready/image
PASS. Owned PID19564 closed and exit verified; no matching engine panic,
validation error, map failure or device loss. Ordinary cold GlassSolar14.22s
and Local4.58s still slow; this does NOT close startup. Window rawlog retained.
App EXE SHA256 `3952fc621156063d97e9e2d8c7ee5fc65f8263e72c9393043fa56c480c8ebecc`.

Web build PASS178.1s, local candidate app2214d1eecc /character681dac9a87 /
stylesbe87a848e6, marked dirty c2160be0 base. This proves local bundling, NOT
public delivery, browser GPU image or FPS.

PUBLISHED53394b1bb3f94cdd514ed87fa24832dd190e8525: Deploy42144684730 SUCCESS,
then independent trusted HTTPS verifier PASS exact revision, landing/game HTML
references, five bundle contents and four UI assets. BuiltAt2026-11-06T01:36:45.591Z,
public app4441f33124 (1817970B), character681dac9a87 (1026496B), stylesbe87a848e6.
Complete verifier receipt `docs/evidence/glass-indexed-storage-20261106/public-release.json`.
Browser Use was unavailable: no new browser GPU/image/FPS acceptance. Native
ordinary-window and fixed replay evidence above remain scoped to native.

The source-contract worker edited only its bounded tests and is closed. Both
backend A/B/A owners exited. No paid Cursor retry. Whole project goal, browser
planet regression, detailed imagery/terrain, cold compilation and native parity
remain open; do not call this one optimization completion of the engine.
