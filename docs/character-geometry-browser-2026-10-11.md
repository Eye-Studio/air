# Actual Browser GPU Geometry Packing

Selected checkout `perf-web-release/gl`, parent d0603e39 plus this checkpoint.
Optional core only; not connected to game draws/refit/history/exposure. Full
platform-parity goal remains active. No public deployment or measured FPS gain.

## Source And Method

- `engine/character/gpu-geometry-packet.mjs`: owned metadata/uniform packets and
  bounded capacity/epoch preflight; returned arrays are copies.
- `shaders/compute/character-geometry-pack.wgsl`: current/prior posed32B to
  raster48B and full XYZ/UV refit20N, pack plus separate admission finalize.
- `qa/character-geometry-owner.html/.mjs`: actual optional
  `rhi/character-pose-pass.mjs` producer, shared skin/support kernels, then
  geometry passes in the SAME current encoder. Bind actual GPU pose/support
  outputs directly. No CPU posed vertex upload between passes.
- Independent oracle compares production CPU fixture pose with explicit legacy
  raster/refit offsets. Full source UVs come from breathing-idle FBX geometry;
  reversed full remaps stress source/compact indexing. Prior pose is separately
  GPU-produced and held until current consumption finishes.
- Readback is diagnostic AFTER all passes, never a gameplay shortcut. Suffix
  guards on raster/refit/admission verify output bounds. Device is diagnostic,
  separate from the game renderer. Seven storage bindings required.
- `tools/character-skinning-fixture.mjs` now exports actual `geometry_uvs`;
  fixtures retain independent production CPU skinning expectations.

## Reproduce

Use a fresh directory, since fixture generator intentionally refuses overwrite:

```text
node tools/character-pose-chain-fixture.mjs .air-agents/evidence/character-geometry-browser-20261011/authored-idle.json authored-idle
node tools/character-pose-chain-fixture.mjs .air-agents/evidence/character-geometry-browser-20261011/authored-running.json authored-running
node tools/character-pose-chain-fixture.mjs .air-agents/evidence/character-geometry-browser-20261011/authored-jumping.json authored-jumping
node tools/static-server.mjs . 4190 127.0.0.1
```

Open `/qa/character-geometry-owner.html` on that server in the existing tab and
press Run geometry GPU checks. Fixtures are ignored diagnostic data, not shipped
assets. Button loads shader sources fresh each run; reload for harness JS edits.

## Actual Evidence

Existing IAB browser2/tab19, same tab reused. Adapter reports nvidia/ampere;
this does not identify the browser graphics API backend or prove M4/Metal.
Final run11cases:5accepted and6deliberatelyREJECTED, run-localGPUerrors[].

| Case | Result | Maximum raster/refit absolute error |
| --- | --- | --- |
| 65vertices, compact remap[64,0,64,32], prior pose | PASS | 2.385e-7 / 0 |
| Same, motion reset | PASS | 0 / 0 |
| Full65,691 authored idle/reset | PASS | 7.153e-7 / 7.153e-7 |
| Full authored running, previous idle | PASS | 7.153e-7 / 7.153e-7 |
| Full authored jumping, previous running | PASS | 7.153e-7 / 7.153e-7 |
| Stale previous epoch | REJECTED | Failed admission |
| Missing pack | REJECTED | Failed admission |
| Missing finalize | REJECTED | Seed remains failed |
| Out-of-range remap | REJECTED | Failed admission |
| Seed status2 instead of1 | REJECTED | Failed admission |
| NaN support affine padding injected AFTER support | REJECTED | Failed admission |

All suffix guards intact. Strict bitwise affine padding avoids NaN comparison
ambiguity. Admission must remain seeded failed before execution and must not
accept partial writes or omitted passes. Position.w carries epoch, not1.

Initial actual compile FAILED: `meta` is reserved WGSL, console witness
2026-10-10T21:33:09.125Z. Coordinator renamed vertexMeta, then actual pipelines
compiled/dispatched twice, with final expanded matrix above. Historical error
is retained; do not describe the all-time console as empty. Imported pose QA
helpers now install UI only when all their own controls exist.

Cursor0ba75929 completed143.18s/exit0/4allowedfiles/no violations. Coordinator
reviewed, hardened affine/admission/bounds checks and performed actual GPU QA.
No paid retry. Host1064PASS/3GPUskip/0FAIL; build app.d6fd41f704/character.644b
PASS; Pro assemblyPASS is only assembly, not this kernel's compilation proof.
Native Naga/Vulkan execution of this NEW geometry kernel is still unverified.

## Independent Game Checkpoint And Limits

Before QA navigation, existing4188 Lake scene eventually finished all enabled
reflection/indirect/atmosphere groups. Loaded app88918ee349/character644b, NOT
new d6fd build. Jolt terrain waits0, freeview, FOV55/f5.6/ISO100, fixed daytime.
Rolling n120 CPUtotal6.15ms/p956.70; character subset2.60/p952.70; GPUtotal
9.24/p959.63; present9.50/p9510.10. This is fixed QA, not ordinary M4 or A/B.
Cold glossyLighting compile59118ms; boot phase18/24 persisted beyond219s before
eventual readiness. Observation timeout is not evidence of deadlock. Cold-start
compilation remains a real open issue; no scheduling fix was made here.

Next: reusable RHI geometry owner, actual raster/refit consumption, coherent
final and prior models, ray reflection prefix, headlamp/exposure/lens visibility
and GPU PRESENTED admission. CPU gameplay/Jolt remains authoritative. Then
matched ordinary scene visual/movement tests and RTX/M4 CPU/GPU median/p95.
Do not enable by default or infer acceleration from the numerical QA.
