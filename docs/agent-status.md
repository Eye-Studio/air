# Agent handoff

## Performance Release Published (2026-10-10, Latest)

Previous PROGRESS (independent review/clean ordinary Lab+Lake); current PROGRESS
(scoped main fast-forward, CI release and independent HTTPS byte verification).
Full goal ACTIVE. Read docs/performance-release-delivery-2026-10-10.md.
Remote main now6a88b617bc546c4393a5c52dde38b7ffe85ca0e6; main checkout
HEAD/index untouched. Actions38033450128 completed SUCCESS/build+deploy.
Public clean6a88b61 built07:10:05.637Z/app5fe20a3638/character6a82b09488;
independent trusted manifest/HTML/bundle bytes PASS. Docker WASM layer CACHED
for unchanged physics, npm build actually ran; not fresh WASM compilation.
No duplicate deploy/Telegram diagnostics. Local Docker attempted hidden launch
but failed Inference Manager socket startup; no reset/deletion. Normal stop
failed/CLI cancelled, local health not resolved. Remote CI release succeeded.
SAME IAB18 now https://airengine.tech/?framePerf=1&gpuPassPerf=1 ordinary Lake
chosen through actual menu; DOM app5fe20a3638/character6a82b09488/errors[].
Actual public game/Jolt geographic-terrain-mesh active/waits0; ALL groups ready
10:17:18local, front outward/opaque/black visor/errors[]. FOV55 via settings,
mono/third-person/Pro/reflections ON, DOFoff/pixelScale2/upscaler1/1280x720.
120rolling GPU14.29-14.35/p9514.62-14.88 CPU9.90/p9510.40-10.71,
present15.30/p9516.30; direct5.64/specular3.74/glass2.23-2.29/glossy1.05ms.
Random spheres/date differ from local, NOT causal A/B/M4/100Hz/regression claim.
Main evidence public-performance-release-20261010/lake-front-full.png/txt.
Water still noisy/banded. SAME IAB18 warm public Lake/front, handoff marked.
NEXT measured CPU BVH/direct-light/specular/water optimization without lowering
requested quality. Keep public/local and numerical/image/quality gates distinct.
No live workers/no paid retries/native restart. Full original gates unchanged.

Worker balance remains roughly1/3 Codex,2/3 Cursor across assignments; no
unnecessary workers to meet a ratio. Earlier cost/job bullets below are historical.

## Historical Handoff (2026-10-01)

Updated 2026-10-01. Full engine goal remains active; acceptance gates are in the
first section of platform-parity-goal.md. Read this short handoff and actual
job state before reading historical logs.

- Cost policy: one Cursor executor, main Codex coordinates/integrates/accepts.
  No Codex subagents by default. Target3-4x lower Codex usage is unmeasured.
- MCP air_cursor registered in the local Codex account. Current sessions may
  use CLI fallback until MCP reload. Workflow: agent-workflow.md.
- Cursor login and remote model listing verified. Account default is Auto.
- Completed review upscaler-review-authenticated-20261001-35933c5a:
  exit0,80.05sec, no edits; no source presentation bug found, one stale test.
- Edit task color-contract-fix-20261001-b8cf1a86 completed in35.459sec, exit0,
  changed only the allowed test file. Coordinator reviewed the patch, checked
  the primary file's SHA256 against the snapshot and integrated it.
- Final JS suite passed28 tests after integration; bridge handshake/scope checks
  and the worker's targeted test passed.
- Controls job player-controls-20261001-af08851d completed452sec with no scope
  violations. Main integrated intent-first facing in actual engine/player.js
  and native player.rs, not the worker's unused helper/wrapper workaround.
  Production JS facing/locomotion tests2 passed; native player tests3 passed.
  Worker model-axis change withheld: negating only one axis mirrors the mesh.
- Character job character-parity-20261001-ef6465e1 completed437sec; scope clean.
  Reviewed/hash-checked/integrated proper-rotation basis, ray-matched browser
  projection and authored dark albedo preservation. Targeted JS tests6 passed.
  Vulkan character-screen-probe passed; full-app visual acceptance still pending.
- Jolt job jolt-runtime-20261001-4a5fbf48 is the next executor; inspect live state.
- Confirmed Jolt adapter is a stub and loader passes an uninitialized module.
  Jolt UI default does not prove simulation. Actual integration remains needed.
- Shared post camera motion fix removes global frame-generation blur override.
  Vulkan motion-blur-probe passed both Y conventions: near10.8px, far0.011px,
  sky0px for translation, rotation equal at near/far. Object motion still unmet.
- User authorized commit/push of verified working milestones, not broken WIP.
- Next: deploy the native
  upscaler change and verify the toggle and resize in the existing app.
- The open native release predates the upscaler change. Restart is authorized.
- Important remaining engine gates: matched scene/settings visual parity,
  DOF Smooth sparse artifacts, compare/stereo/frame-generation controls,
  character reflections/direct headlamp lighting, measured frame costs.
- MetalFX/Metal and PlayStation runtime claims require their actual platforms.
- Account-wide Codex weekly baseline:68% used, reset epoch1791050560. This
  snapshot does not isolate task spend or prove any reduction.
