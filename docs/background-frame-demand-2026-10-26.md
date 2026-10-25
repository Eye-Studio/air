# Background Frame Demand And Contention

## Accepted Host Policy

`rhi/frame-demand.js::shouldPresent` is a pure timestamp/host-state policy,
loaded before `env/browser/app.js`. Visible focused presentation is unchanged.
Visible unfocused mono windows request at most5FPS; hidden mono tabs at most1FPS.
Stereo/immersive preview and fixed precisionQA bypass the background cap.
First presentation and timestamp rewind recover immediately; foreground focus
bypasses the cooldown without needing a reset or accumulated render debt.

The actual host gate follows physics, Rocket session, audio flush, controls,
camera, character update and exposure/HUD. It precedes BVH packing/GPU uploads,
rigid capture, temporal rendering and all presented pose/camera commits. A busy
background iteration does not pretend to be a frame-generation skip or a
presented frame. Diagnostic `backgroundSkip` counts this separately; CPU/GPU
timing samples still describe presented frames, not background simulation work.
`lastPresentTimeMs` now changes after successful presentFrame returns, so an
upload/refit failure does not consume the background budget. Existing global
targetFps behavior before simulation is unchanged and is a separate contract.

`tests/frame-demand.test.mjs` executes high-frequency simulation/demand loops,
5/1FPS boundaries, focus recovery, clock rewind, invalid input, stereo/QA bypass,
actual host early-return block and source ordering around commits/uploads/audio.
It also verifies the dedicated skip counter and script order. No shader, scene,
physics, pose quality, native window or GPU resource layout was changed.

## Runtime Evidence And Limits

Existing Chrome3 QA4445 loaded app.5155547fdb on trusted LAN HTTPS4173. Ordinary
Orbit full Glass/Specular/Atmosphere ready, actor/ribs/limb image retained, focus
true/visible, backgroundSkip0 (expected foreground behavior). GPU54.10ms and
low whole-frame FPS remain observations, NOT an accepted performance target.
The actual OS-unfocused branch was not reliably exercised by automation:
raising native MENU and later reading browser state still reported focus=true.
Background limits have executable host/unit coverage, not a claimed measured
isolated-device speedup. Final timestamp-placement refinement followed this
runtime build and passed source-order/unit checks, not another full GPU run.

Critical confounder: after QA returned to MENU, nvidia-smi STILL reported100%
GPU/160.19W/1890MHz. Windows GPU-engine counters attributed88%3D to Chrome
GPUprocess24832, not native5524 (its scene profiler stopped20:45:35Z/MENU).
Read-only second public Rocket4372 observations showed FPS70.6 then75.7 and its
clock20:54:26->20:59:24 while mission stayed paused at130.02s/78384.12m with
"window inactive". This is repeated changing HUD evidence, not a stale FPS
label alone. It is a likely competing renderer, not exclusive per-tab GPU proof.
Do not call earlier active-QA upload latency an exclusive-device engine cost.
Per-command GPU timings remain scoped observations under potential contention.

User approval requested before exiting the preserved Rocket flight; still pending
at this checkpoint. Do not reload/reset it without that approval. No business tabs
were touched. Stale agent QA4432/4202 was read as Not found then closed; no app
state lost. Native window5524 and LAN server15260 preserved; no new server/tab.

## Rejected Completion Budget

Prototype maxPending1/2 with nonblocking onSubmittedWorkDone and host admission
had10 executable queue/ordering/error/disposal tests passing after integration.
But real Chrome max1 produced13frames/2141RAFs,2127GPUbusy skips, scene interval
median22524.65ms; only3fullGlass GPU samples after warmup. A follow-up empty-submit
flush still produced11frames/739RAFs,728busy skips, median4382.85ms, just1Glass
sample. Lower per-present CPU4ms does not compensate for0.1..0.4FPS. Neither is
a full-ready120-sample performance comparison. Contention remained uncontrolled.
All helper, RHI integration, query switch, empty submit and prototype tests were
removed; do not ship or retry this blindly as an accepted optimization.

Cursor b2c1564d164.58s/exit0/one allowed test file/no violations, no retry.
Isolated snapshot lacked coordinator helper; report's missing-source failures
were not production failures. Coordinator integrated, fixed assert.throws return
assumptions/comment-matching/soft skips and ran10tests before rejecting runtime.
No live worker remains. Final full source suite1401total/1386pass/15skip/0fail;
web build and diff check pass. Full platform/water/world/rocket/XR/performance
goal remains ACTIVE. Next isolate GPU load with approved flight preservation
decision before further upload/queue experiments or any whole-game FPS claim.
