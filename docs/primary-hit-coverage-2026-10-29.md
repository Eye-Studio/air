# One-Shot Primary Hit Coverage

This is opt-in diagnostic instrumentation, not a rendering optimization or a
certificate that a future frame can omit glass. Local V2 readback/lifetime
acceptance passed; this is not an Earth image/FPS fix or a public release.

## Ownership And Implementation

- `engine/render/primary-hit-stats.js` decodes existing GBuffer `hit0.w`
  (f32 metric distance) and `hit2.b` (f16 packed flags). Ring bit4 is the
  primary Glass eligibility test; water bit8 is counted separately. Categories
  can overlap. Raster character18/rigid80 include post-transport metadata bit16;
  accept that bit without treating it as geometry. Nonfinite/unknown data is
  reported, not silently classified. An initial live capture exposed this
  decoder omission; that partial report is not final coverage evidence.
- `rhi/webgpu-primary-readback.js` performs exactly two padded texture copies
  on a manual request, then asynchronous mapping. Both mappings settle before
  destruction. Scene close drains this owner before target/device retirement;
  late results cannot publish into a closed scene.
- `rhi/webgpu-frame-targets.js` adds COPY_SRC to hit2 only when opted in.
  Generation/extent checks reject a snapshot after resize. A snapshot is valid
  only after one full-target mono primary view was actually submitted.
- `env/browser/primary-hit-probe-ui.js` owns its UI/listener with the scene
  abort signal. There is no timer, per-frame copy, new WGSL or normal-frame
  diagnostic GPU allocation. CPU buffer staging is limited to64MiB combined.

## Reproduction

Use the existing loopback HTTPS tab with
`/ground/?scene=earth&framePerf=1&gpuPassPerf=1&primaryHitProbe=1`.
The app requires loopback plus explicit profiling/probe flags; LAN and public
hosts cannot enable this UI. Click `Capture primary hit coverage` after a real
scene frame. Preserve the JSON, pipeline/terrain readiness, screenshot and
console errors together. Sampling a partially loaded scene is not final demand
evidence. Never turn a negative snapshot into a permanent scene capability.

## Verification

Node tests cover producer channel/format agreement, all known flag combinations,
half values, misses/unknowns, padded rows and typed offsets, allocation cap,
resize generations, map failure/sibling drain, close/late publication, UI abort
and host opt-in. These checks are not GPU execution, image or FPS acceptance.
Native has no new readback host; shared render math is unchanged.

## Actual Local V2

Clean `e5508116a10753396c6b73d931ec840eb66da294`, app.cc9ee83512.js,
existing Chrome tab1570324723, RTX3060Ti/driver617.42. Clean Node2367PASS,
21skip/2388total/51.75s, build104.6s/dirtyfalse. Shared pass assembly also
passes; it is not GPU compilation proof. Development commits417dd0c0/751471a7.

V2 report serial1788, generation1, internal788x638:502744pixels,
376398valid/126346miss/0unknown;11926character,198321body,166151ordinary,
0Ring/Water/rigid. Terrain/global relief ready; atmosphere/base Glass ready,
Specular/glossy/indirect idle by existing reflection-OFF settings, cloudsOFF.
This proves zero primary Glass only for this recorded frame. It does not
justify disabling world rings/secondary queries or future-frame work.

Retained `evidence/primary-hit-coverage-2026-10-29/v2-*` contains actual
report, AX, image, compile events, errors[] and menu return. The panel count
after menu is0, final errors[]. Earlier V1/partial captures have the missing
post-transport decoder bit and are superseded, not final demand evidence.

The actual image is a night view with a disproportionately bright actor;
do not call it quality accepted. Rolling120 GPU group medians38.99ms total,
22.28Direct/6.42Trace/5.11Atmosphere/3.41Glass locate the hot group only.
RAF/focus windows mix~1Hz with bursts; subsequent clock snapshot was P5,
630/810MHz,41%GPU. This is NOT foreground FPS, matched A/B or a speedup.
V2 same-source compilation still reports atmosphere17.841s, local lighting
26.207s, Glass solar118.375s. No cold-driver-cache control was performed.

Independent Codex Ampere source review found that inactive Glass marker-only
stores ALREADY exist in generateGlassContinuations and are retained by the
dry1104-byte graph. Expand/local/solar/Compose guard base.isGlass before stale
aggregate reads; inactive Compose still writes lit RGB plus packed primary
distance. Prior method: docs/glass-marker-stores-2026-10-10.md. No new shader
change/test run or saving was claimed from this review; worker closed.

Do not repeat marker-store implementation or promote this instrumentation as
a performance fix. Prioritize actual Direct-stage costs and safe same-frame
GPU demand scheduling, retaining all color/distance/geometry contracts.
At the V2-only checkpoint public runtime was93069194/main8a0aab96. The accepted
instrumentation was subsequently included with the exact-zero guard in public
02c4910c; see docs/solar-zero-visibility-2026-10-29.md for actual delivery gates.
The accepted930 rollback is .air-agents/dist-before-primary-hit-5e763483.
