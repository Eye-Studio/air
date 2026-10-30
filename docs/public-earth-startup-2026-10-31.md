# Ordinary Published Earth Startup

## Actual Observation
Opened the ordinary Earth on airengine.tech in existing Chrome tab1570325110,
without a precision-QA scene or modified shaders. Public app1791b5585f/runtime
3ff2ca6d, RTX3060Ti. Current source readiness is NOT acceptable startup speed.
Observed first pipeline request21:51:57.586UTC, final requested reflection
ready22:00:14.797UTC: 497.211seconds (8min17s). This is one uncontrolled cache/
clock run, not a universal cold-cache benchmark or a measured regression ratio.

| Stage | Observed Compiler Duration |
| --- | ---: |
| Trace |10.983s |
| DirectPrepare |38.014s |
| Atmosphere |16.877s |
| GlassPrepare |71.441s |
| GlassSolarLighting |102.191s |
| GlassCompose |32.191s |
| SpecularExpand |16.420s |
| SpecularSolarLighting |96.724s |

Core first scene is shown before optional reflection completion. All requested
base reflection stages eventually became ready; glossy/indirect were idle,
matching settings. No current-run console errors. Only ordinary FBX unsupported
SpecularFactor/more-than-four-weights warnings were present.

## Settings, Image And Measurement Limits
DOM settings confirm ray tracing, analytical shadows/CPU character shadows,
reflections and reflection shadows ON, glossy OFF, reflection distance140m,
atmosphere100%, cloudsOFF. Real GLO30/ETOPO collider and3photo layers were
active. No quality toggle was lowered. The near camera view is substantially
occluded by a large sphere and is NOT ordinary visual acceptance of the Earth
composition or the astronaut. Captures preserve that finding, not a flattering
QA substitute. Opening/closing settings and normal menu return succeeded.

Browser RAF remained about1008ms despite reported visibility/focus. A finite
nvidia-smi observation during the scene was P5/675MHz graphics/810MHz memory,
4%GPU/30.35W. Idle and mixed rolling timestamps are therefore NOT a full-load
performance comparison or foregroundFPS. The public `gpuBurst=1` URL cannot
activate the existing bounded scheduler because it is loopback precision-QA
only. Do not claim a bounded public GPU run happened.

Independent source review also found that merely widening that gate would
miss frame-demand throttling, skipped-frame duration bounds, fence-failure
recovery and fresh-window/readiness reporting. No unsafe public gate widening
was performed in this turn.

Evidence: `docs/evidence/planet-regression-isolation-2026-10-30/` prefixes
`public-earth-ordinary-*` and `public-earth-startup-settings-*` retain raw
compile logs, real screenshots and DOM settings. Same tab ended in public
GROUND menu, no live scene/compiler. No duplicate server/window/deployment.

## Next Open Work Admission Gate
Read `primary-glass-demand-audit-2026-10-29.md` and
`primary-hit-coverage-2026-10-29.md`: these ALREADY establish that every non-Lab
scene owns a ring, and one older recorded Earth frame has zero Glass pixels.
Do not repeat that audit or delete the ring/secondary queries to obtain speed.

The genuinely open step is same-frame GPU tile demand and indirect dispatch,
with exact GBuffer predicates and correct inactive color/distance ownership.
CPU snapshots cannot certify a changed view. Current bounded specialist work
is shared classifier/finalizer source and tests ONLY; native/browser host,
real GPU omission/stale/recovery gates and total-frame cost remain unproven.
This may remove empty dispatch work; it does NOT by itself cure compilation.
Startup scheduling is separate and must not move a multi-minute stall to the
first visible glass pixel. No new production optimization was deployed here.
