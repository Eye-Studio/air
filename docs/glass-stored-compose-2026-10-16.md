# Indexed glass composition

## Change And Boundaries

`shaders/webgpu/ray-glass-transport-builder.js` previously passed the entire
3024-byte `GlassContinuationPixel` to `continuationCompose`, then passed parent
arrays by value to `continuationComposeLeg`. The new production entry calls
`continuationComposeStored(recordIndex)` and reads the required storage fields
through `continuationComposeStoredLeg`. This avoids forcing large intermediate
values with dynamic array indexing. It is an access-pattern change, not fewer
optical rays or an altered atmosphere approximation.

The stored helpers are mechanically derived from the unchanged value helpers,
which remain diagnostic oracles. The 3024-byte ABI, leg/terminal counts, water
weights, exit attenuation, atmosphere conditions, addition order, glint, glow
and behind distance are unchanged. Both browser and native consume this shared
generator; generated WGSL is not independently edited.

Primary native implementation and selected browser tree differ elsewhere.
Only the same16-line helper-generation addition and three call/assembly changes
were promoted to `.air-agents/releases/ground-ui-20261013`. Its newer inactive
guards, shader specialization and other changes were preserved. Do not replace
that file with the older primary copy or ship primary's unrelated native/water
WIP. Native source remains primary WIP; the scoped feature branch publishes
the selected shared generator and source regression test, not native parity.

## GPU And Review Evidence

Primary tool `native/tools/glass-continuation-fixture.mjs --stored-compose
--tiled` ran370 numerical transport cases on Vulkan with24 reused tiles and
63504-byte scratch. PASS. Omitted-lighting negative fails actual0 vs expected
0.21996 at case0. These controlled ports are not actual scene optics.

Independent Codex Hubble found outer composition was under-tested. Added exact
reverse-equivalence assertions for BOTH helpers plus `--compose-witness`:
three distinct parents, four water terminals, exit attenuation, nonzero glint,
alternating glow, independent CPU ordered-f32 oracle and by-value GPU reference.
370 cases PASS. `--compose-witness --omit-glint` actually fails case0 at
0.19464429 vs0.20464431. Follow-up review found no concrete new defect.
Limits: this rich composition fixture is untiled, skips expand/lighting and
atmosphere, and RGB varies only with glow parity. The separate tiled transport
fixture provides complementary indexing/transport coverage, not arbitrary
wrong-record or all-domain certification.

Primary33 affected JS tests pass; default-Jolt native application182 pass,
5ignored, zero failures/filtered,24.37s. Selected browser full suite1114 pass,
1skip, zero failures (1115 total). Selected assembly check passes; assembly
alone is not actual WebGPU compilation or a visual/performance measurement.

## Actual Native Scene Comparison

Same Vulkan RTX3060Ti, hidden1280x720 window, actual640x360,120warmup and120
measured frames, default Ray/shadows/reflections retained, coverageAA off.
Compare against `native-orbit-gpu-profile-2026-10-16.md` A2. Timestamp readback
is blocking diagnostic mode, NOT normal gameplay FPS or a fullscreen benchmark.

| Median ms | Prior A2 | Indexed compose B |
| --- | ---: | ---: |
| Whole GPU encoder | 72.615936 | 41.700352 |
| Glass family | 54.794240 | 25.271296 |
| Whole GPU p95 | 73.749504 | 42.881024 |

GPU frame time dropped42.6%; glass approximately54 percent. Both actual smoke
reports pass existing finite/environment/character/grounded-physics gates.
This still FAILS the10ms budget. No100FPS/M4/web performance claim.

Compared A2->B: direct records exactly match; scene HDR133 changed half words
of921600, maximum raw-u16 distance2; post140, maximum distance6. Decoded640x360
PNG differs in exactly ONE pixel/channel by1/255. Baseline A1->A2 already has
non-bitwise HDR variation, but that does not prove the source of B differences.
No tolerance was widened in the GPU fixture. Candidate scene PNG inspected;
global orbital floor, lighting and all requested feature gates remain separate.

Actual native executable SHA-256:
`72446A6C22382F5D09D4C0609951D86F61CF8E277DCE68A7E3506C92D345A70E`.
Primary source blobs: builder `e5d0d807222c2f79c69fc893a9c00ece9ffc46d2`,
fixture `c1f739103d545c7b3a349692495ee7f3fdd413bf`,
tests `7f8acc4c7751cb98a9d14502051c2b355309c891`.

Local evidence under `.air-agents/`:
`glass-stored-compose-{gpu,negative,witness,witness-negative}` logs/fixtures
(witness filenames omit `compose`), `orbit-stored-compose-20261016/report.json`,
`glass-stored-compose-{js-tests,native-tests,selected-tests}-20261016.log`.
Subsequent first-tile stage run also completed exit0, passedtrue120samples:
GPU41.547776ms. First-tile compose fell2.068480->0.142336ms (about14.5x), while
prepare0.757760, expand1.181696 and lighting0.099328ms stayed approximately at
prior cost. Remaining tiles together22.870016ms. This strengthens attribution
to stored composition; first-tile totals still must not be extrapolated.

Selected web build also passed, app.40e7c9c55b.js; its manifest honestly reports
local changes on normal HEAD25ab. This is not a public deployment or an exact
feature-commit release build.

Scoped candidate was additionally exported without unrelated water/native WIP.
After providing the existing optimized shared WASM `pkg` artifact, clean tests:
1103pass,1skip,zero fail (1104total),8.77s; clean web build passed. The first
export run lacked this ignored build artifact and failed module imports, not
the renderer tests; both logs are retained. Candidate source tree5969f11b;
subsequent changes are documentation/skill routing only. A scope correction
keeps primary's unrelated skill WIP out of the candidate net diff.

## Open Work

Verify browser actual pipelines/image,
M4, DX12 and cold startup. Continue reducing remaining glass/direct costs
without removing requested refraction/atmosphere. Keep demand-driven native
compilation and all original platform/water/world gates. No public deployment
is accepted from this native diagnostic comparison alone.
