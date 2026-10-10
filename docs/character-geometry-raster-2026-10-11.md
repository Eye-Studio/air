# GPU Pose To Actual Character Raster

Selected perf-web-release checkout, parent6f324034 plus this checkpoint.
Optional RHI/raster adapter integrated and actually executed in browser QA;
NOT enabled in the game loop/default settings. Full goal remains ACTIVE.

## Implementation And Contracts

- `rhi/character-geometry-pass.mjs` owns pack/finalize/draw-gate pipelines,
  bounded slots and immutable metadata residency. Outputs retain peak sizes;
  replacement buffers retire behind submitted-prefix fences. Partial allocation
  or model-copy failure closes the owner; discard encoder, abort producer,
  dispose/recreate. No partial frame recovery or submitting an aborted encoder.
- `rhi/character-pose-pass.mjs` now authenticates device, producer encoder and
  encoded-current versus pinned-submitted-prior publications through private
  records. Release/dispose/loss revoke them; foreign records cannot bind.
- `shaders/compute/character-geometry-pack.wgsl` binding8 is previous support;
  now EIGHT storage bindings. Motion-valid packing checks prior affine model,
  finite lamp/details and exact prior epoch/status, not just prior vertices.
- `shaders/compute/character-geometry-consumers.wgsl` checks current geometry
  admission after finalize and emits drawIndexedIndirect5words or clears them.
  Host seeds arguments zero; omitted gate therefore also cannot draw stale data.
- `rhi/character-pass.js` optional third factory argument `{gpuGeometryPass}`;
  mesh owns `gpuGeometryMetadata`, drawState owns `gpuGeometry` publication.
  Adapter checks metadata identity and exact full/compact/index counts. GPU
  vertices replace CPU interleave/upload; current/prior model64B copies target
  uniform64/384 AFTER host write and BEFORE each surface/projected-shadow draw.
  GPU motionValid overrides CPU filler flag. Real indirect draws use the gate.
  No owner/readback/submit hidden in the raster adapter; normal CPU path unchanged.
- Slot release is a no-future-consumer vow, not GPU success/PRESENTED commit.
  Caller must hold both pose publications through encoding and submission of
  all consumers. `afterSubmit` is only immediately AFTER actual queue.submit.
  Output contents/host receipt never substitute for frame/history admission.

API: `createCharacterGeometryPass(device,{source,consumerSource,maxSlots=3,
maxStaticPackets=8})`; `encode(encoder,{current,previous,metadata,indexCount,
motionValid})`; `prepareRaster(encoder,pub,uniform,mesh)`;
`afterSubmit/release/abort/retireStatic/dispose`, resourceState.
The owner itself never submits or maps GPU buffers. Stable owned metadata
identity is required; garbage collection is not GPU residency eviction.

## Actual Browser Evidence

Same IAB2/tab19, nvidia/ampere diagnostic device, source4190 server. Actual
shared character shader/pass, original284400indices,65,691 full vertices, UVs
checked equal baked-v5 asset. Canonical material-textures.json selects albedo;
never infer Color.png is the real color map from its name. Material diagnostic
uses linear albedo, no display transfer or environmental lighting acceptance.
CPU oracle uses independent production skin/support fixture; no CPU posed
upload into GPU path. Readback is AFTER actual indirect raster draw, QA-only.

| Case | Painted pixels | CPU/GPU contour mismatch | Changed RGB components / max byte error | Maximum velocity error |
| --- | --- | --- | --- | --- |
| idle/front | 18600 | 0 | 18 / 1 | 0 |
| running/low | 15281 | 0 | 26 / 2 | 0.03125px |
| jumping/above | 13810 | 0 | 24 / 1 | 0.03125px |

320x320 per image. Full CoC and log-depth output exact in all accepted pixels;
idle motion0, all running/jump painted pixels have nonzero motion. Half-float
velocity error bounded .001+.001*abs(CPUvalue), not falsely called bit-identical.
Actual screenshots inspected front/low/above: exterior suit details/black visor,
full body contained, posed limbs agree. This is diagnostic material acceptance,
NOT shaded optics, gameplay collisions or full motion-blur/temporal acceptance.

Missing pack, missing finalize and failed prior support AFTER prior GPU producer:
all zero indirect arguments AND0painted pixels despite prior successful reuse.
Final run-localGPUerrors[], owned/live/pending/staticResident0 after disposal.
Previous compact/reversed-UV numerical QA rerun11cases PASS on NEW binding8 ABI,
full pose max7.153e-7 unchanged. No all-time empty-console claim.

Initial QA self-read/write texture alias caused an INVALID command buffer
(21:48:19 /21:50:00 UTC); fixed separate input texture, not bypassed validation.
Early CPU/GPU numerical image agreement hid wrong Color.png and cropped jump;
actual screenshots caught both. Canonical atlas + per-pose bounds framing fixed
the harness. Linear/sRGB threshold witness21:53:29 retained; threshold uses
linear albedo rather than display-white180. These are not game asset changes.

Codex Hume the4th completed two disjoint gate shader/test files,8hosttests PASS,
reviewed by coordinator, agent CLOSED. No Cursor executor this continuation;
no paid retry/new browser tab. Coordinator owner/lifetime tests6PASS, raster
half-float/oracle regressions3PASS. Full1079PASS/3GPUskip/0FAIL. Build appaf528b6727/
character644bPASS; shader assembly is not runtime proof. NEW kernels' native
Naga/Vulkan and Metal/M4 execution remain OPEN.

## Reproduce And Remaining Gates

CPU-default game smoke also completed in SAME tab19 on dist4188. Loaded actual
app.af528b6727.js/character.644b5c442d.js,1280x720 canvas, fixed daylight lake
QA camera2m/waves12.5s, GPU refit enabled/direct split/specular grouped.
Boot overlay disappeared after reflection warmup observed249.8s; image inspected,
Jolt geographic terrain collider active, no NEW4188 console errors.
120samples CPU median6.20/p956.50ms,GPU full encoder9.24/p959.70ms,
RAF9.50/p9510.20ms; transport-stage rolling timestamps present. This is fixed
fallback smoke, not GPU pose gameplay/ordinary-game A-B/M4 performance proof.
Cold pipeline startup remains a separate unresolved cost.

Generate the three fixtures as described in
docs/character-geometry-browser-2026-10-11.md (fresh files only), serve repository
with `node tools/static-server.mjs . 4190 127.0.0.1`, open
`/qa/character-geometry-raster.html` in the existing tab, press Run actual raster
checks; view buttons show saved front/low/above pairs. Loopback HTTP is a local
WebGPU diagnostic secure context, not the public/LAN HTTPS deployment.

Next actual full BVH refit must consume refitBuffer/final GPU model and propagate
geometry admission; reflection ray prefix, model-derived sphere/capsules,
headlamp/exposure/lens visibility and PRESENTED history still need coherent GPU
ports. Then full game all-eye/scene/transition/loss and ordinary RTX/M4 CPU/GPU
timings before default enable/public promotion. No frame-time savings measured
here, no public deployment, no reduction of original platform-parity scope.
