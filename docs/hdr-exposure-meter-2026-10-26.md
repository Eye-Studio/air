# HDR Frame Metering Instead Of Weather-Based Exposure

Follow-up diagnosis: docs/world-base-atmosphere-2026-10-26.md confirms browser
omitted primary atmosphere while reflections compiled. World base now includes
it independently, matching native. Actual MeterHDR.762 before/after reflection
readiness explains why the earlier.0434 pre-atmosphere capture was NOT a stable
fully composed scene. Do not use that early image as final visual acceptance.

Previous continuation made concrete progress: ff37fabe connects shared fine
GPU/Jolt elevation. This continuation diagnoses the ordinary geographic image,
not another elevation helper. All whole-planet/native/performance gates remain.

## Defect And Implementation

`env/browser/app.js::estimateCameraSceneLuminance` predicted luminance from
sun height, approximate sky openness and weather, without reading rendered
surface brightness. Over a dark actual photo this closed the iris despite the
dark image. Missing photos were only part of the problem: the same issue was
observed over the existing Alps135/30 child at47N/10.5E/20km.

- `shaders/webgpu/exposure-meter.mjs` supplies ONE shared dependency-free WGSL
  compute module. It loads a fixed16x16 stratified grid from unexposed linear
  HDR, applies Rec709 luminance weights and reduces log luminance in four8x8
  workgroups. Four vec2(logSum,count) results occupy32B. Finite luminance is
  clamped1e-4..64 for metering, not for rendered color; invalid samples excluded.
  CPU geometric-mean decode validates the exact bounded reduction.
- `rhi/exposure-meter.mjs` owns lazy asynchronous compilation, output/readback
  buffers (64B total), one outstanding encoder/map, view-identity bind-group
  reuse and at-most5Hz scheduling. No frame awaits mapAsync, submitted work or
  compilation. Mapping starts ONLY after successful matching submit; abort
  releases encoder admission, disposal drains compilation/mapping before GPU
  destruction. Failures report once and never trigger paid/compiler retries.
- Browser module registration injects this generic renderer service. RHI
  meters fxColor after all view composition, before exposure/display transfer,
  on actual scene-render frames only. Fresh snapshots feed existing iris/ISO
  adaptation; the old estimator is only startup/stale/failure fallback.
- AutoISO OFF admits no meter compilation or dispatch. `gpuExposure=0` is an
  explicit diagnostic reverse control retaining old auto-exposure estimation.
  HUD prints `Meter HDR` only for a fresh actual measurement. No geography or
  game-specific brightness boost, extra sun, gamma adjustment or texture edit.
- Native assembly exports EXACT same module as exposure-meter.wgsl; native
  build parses/validates it with Naga. Native ordinary host metering remains
  UNIMPLEMENTED, not feature-parity acceptance.

## Executed Evidence

- `node --test tests/exposure-meter.test.mjs`:3PASS including reduction,
  pending compile/disposal, no compile when disabled, one map, actual matching
  submit ownership, low-rate scheduling, view change and no late allocation.
- Existing extracted-RHI disposal fixtures were updated for the new owned
  resource; real retirement failure/retry tests still pass. Full npm suite
  1600PASS15skip1615total. Build PASS. Native offline all-targets/native-jolt
  check and shared Naga PASS12.95s; no native window restart.
- Actual `tests/exposure-meter-gpu.html` passes5 real textures: dim.001,
  middle.18,HDR2, contrasted.01/1 ->geometric mean.1, black ->floor.0001,
  256valid samples each, no GPU errors. Same driver as ordinary renderer.
- Ordinary scene47N/10.5E/20km over existing photo: actual `Meter HDR0.0434`,
  iris aboutf/2.6, ISO121, brighter visible terrain. Before, unmetered view was
  dark at aboutf/14 and ISO88. Reverse `gpuExposure=0` has no meter HUD and
  closes iris again. These are observed adaptation states, NOT a synchronized
  pixel-diff or fixed-duration equilibrium test. IMPORTANT: the later reverse
  capture shows much stronger blue atmospheric haze than the first metered
  capture. Scalar exposure alone cannot explain that hue/transport change.
  Optional-stage readiness/time-of-day were NOT held fixed; the A/B images do
  NOT isolate an exposure-only visual improvement. Investigate progressive
  atmospheric/transport publication before claiming full visual correction.
- Raw UI/GPU results and images under
  `docs/evidence/hdr-meter-2026-10-26/`. FBX unsupported SpecularFactor and
  >4weights warnings remain; no new observed console/GPU error. Background
  window runs1FPS by existing demand policy, NOT foreground performance proof.

Reproduce at existing local HTTPS:
`/ground/?scene=earth&globalRelief=1&fineRelief=1&spawnLat=46.5&spawnLon=9.5&geoLat=47&geoLon=10.5&geoHeight=20000&geoSun=1`.
Append `&gpuExposure=0` for the estimation-only control. Local fine tiles must
be staged in dist; normal release still excludes ignored whole60s pack.

## Limits And Next Work

This improves exposure, NOT photo resolution or complete planetary terrain.
The500m source is visibly overmagnified; the two missing Alps children still
time out, coverage2/4. Fine residency remains fixed, polar fine topology,
dynamic atomic source publication, permanent global asset distribution,
native consumers and controlled FPS are open. Do not call these images a
finished Google-Earth-style result.

Metering is a small geometric-mean baseline, not a percentile histogram or
absolute photometric calibration. Thin bright objects can fall between samples;
all views currently share the frame meter. Native runtime/per-eye metering,
Lab/Lake/Glass/Orbit exposure regression images and foreground timestamp cost
are not accepted. Existing Lab exposure cap is preserved, not re-calibrated.
The whole-scene optional-stage consistency gate remains open even for Earth.

Cursor read-only geographic-shading-review-20261026-v1-34f43eb8 timed out180s
without report or edits. No automatic paid retry; coordinator independently
found and tested the actual CPU-estimation path. Preserve this distinction.
