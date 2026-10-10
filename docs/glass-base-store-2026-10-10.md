# Glass Continuation Store Optimization (2026-10-10)

Later QA audit: historical lab reloads regenerated Math.random spheres despite
the fixed camera/clock. Those timing differences are not a fully controlled
A/B or attributable percentage. Numerical GPU equivalence remains valid.
Use seeded QA in docs/specular-color-store-2026-10-10.md.

## Implementation And Invariant
shaders/webgpu/ray-glass-transport-builder.js generates preparation as
`glassStageRecords[recordIndex].base = record`, not a whole zeroed
GlassContinuationPixel. The ABI remains3024 bytes; base528 bytes. This avoids
writing unused descendant records across opaque pixels; no pass, ray, material,
shadow, Fresnel, attenuation or atmosphere algorithm is removed.

Prepare resets the entire base (including isGlass/legCount). Expand skips
non-glass, otherwise writes each used parent from a fresh zero-initialized local
parent. Lighting then writes every used leaf color. Compose gates by isGlass
and reads only base.legCount parents / parent.rayCount leaves. The existing
prepare -> expand -> lighting -> compose ordering and identical tile snapshot
are mandatory. Inactive parents may retain arbitrary values and are not
observable in output. Whole-record by-value copies remain a compiler-dependent
cost; do not infer that member stores remove every physical load/write.

## Independent Review And GPU Evidence
Codex Hypatia the3rd reviewed exact release worktree d3df0c8 read-only and
found no source-level blocker. Confirmed all used parent fields overwritten,
non-glass guard and per-tile dispatch ordering. Worker closed. Source review
is not GPU or performance proof.

Main-tree tools/glass-base-store-fixture.mjs takes an explicit source-root,
loads that root's shader chunks AND water-secondary generator, verifies the
actual base-only prepare and exact selected continuation helper text, then
builds poisoned-parent fixtures through native/tools/glass-continuation-fixture.mjs.
Finite flags plus NaN color/geometry/weights populate all three old parents.
Independent CPU ports and original production glassShadeLeg are retained.
Initial fixture v1 failed shader parsing because main-WIP water helper had a
surfaceId field absent in release Hit. v2 uses selected-root dependencies;
the mismatch was corrected, not suppressed or interpreted as numerical output.

Actual existing native/target/debug/glass-continuation-probe.exe (SHA256
f13ee0437ee558951ef7264f6f334715f4e3b87ea070ceab46218eac6444f955)
on RTX3060Ti / NVIDIA617.14 / Vulkan compiled five pipelines and passed370
cases against CPU and production baseline. Tiled variant passed370 cases over
24tiles, view37x10, scratch63504 bytes. It reuses scratch across partial tiles.
Executed negative control omitting parent overwrite failed with NaN on case0
(exit1), as required. No tolerance was loosened.

Selected assembled source SHA256:
8598225b011a4c50dfcd54e474d8fa90fc2154ea57d2006f9495008ec1fd8ff7.
Evidence remains under main .air-agents/evidence/glass-base-poison-20261010-*.
Fixture scope: controlled opaque secondary ports, TIR/enter/exit and re-resolution
policies; not a full glass-over-water geometric scene or native gameplay.

Reproduction from the main working tree (fresh output paths):
```text
node tools/glass-base-store-fixture.mjs <release-source-root> .air-agents/evidence/<fresh>.json --tiled
native/target/debug/glass-continuation-probe.exe .air-agents/evidence/<fresh>.json
```
Add --stale-parent-control and require probe exit1 for the executed negative.

## Actual Browser Performance
Same IAB15, fixed qa=lab-front daylight/camera, framePerf=1&gpuPassPerf=1,
output1280x720, unchanged quality settings. Prior GPU median24.31ms,
glass6.36ms. Candidate app.f838b875ef after120samples: GPU20.64ms/p9521.24ms,
glass2.29ms/p952.62ms, direct8.06ms, specular5.24ms, glossy4.52ms.
CPU9.80ms median. Screenshot .air-agents/evidence/lab-glass-base-store-20261010.png
shows unchanged opaque rear suit and floor; errors[]. Local NVIDIA only, not
M4 or100FPS acceptance. QA's cumulative300-frame label includes warmup;
use rolling GPU timestamp results, not its mixed summary, for this comparison.

## Host Checks And Limits
tests/glass-base-store.test.mjs verifies generated producer ownership, guards,
bounds, ABI and downstream fxScratch/distance flow. Ten focused main tests and
804 clean release tests pass. Build and assembly checks pass.

Clean native assembly was stale (missing water-wave model, water registration,
water and motion chunks). native/tools/assemble-shaders.mjs now loads those
shared sources; cargo check --offline --bin gl-native passes, including Naga
ray.wgsl validation/SPIR-V generation. That build's validator covers monolithic
ray.wgsl, not every generated shader; browser pipelines and fixture GPU checks
are separate evidence. Native staged-dispatch parity is not established.

native/build.rs now tracks engine/water/wave-model.js changes too, preventing
stale WGSL after updates to the newly loaded dependency.

Actual same-tab qa=orbit-near reached gameplay/errors[], glass/ribs and Earth
visible. GPU9.50ms/p959.83ms, glass4.26ms over120samples; NOT a matched orbit
speedup or complete optics acceptance. Image saved at
.air-agents/evidence/orbit-glass-base-store-20261010.png. No new obvious visual
failure observed in this scoped shader-store check. Public shipment pending.
Overall frame
budget, M4 gameplay, astronaut front/low-angle witnesses, water/geography/audio
delivery and native parity remain open. Do not close the full project goal.
