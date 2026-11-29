# Boot Progress Task Scheduling

Boot UI progress must yield main-thread work without requiring a presented
frame. Previously the application supplied a two-RAF promise before and after
each boot phase. Throttled or suspended RAF could therefore delay cached work
by four callbacks per phase.

`env/browser/boot-progress.js` exports `yieldTask`: scheduler.yield when
available, otherwise a MessageChannel task with both ports closed after
delivery, otherwise setTimeout0. The default reporter and application boot
helper use it. Explicit injected awaitPaint callbacks remain supported.

This is NOT a guarantee that a progress label has been painted. Do not use
the helper as a GPU fence, screenshot-ready promise or readback barrier.
Rendering remains RAF-driven; this change does not alter frame rate, GPU
quality, shader source, cold compiler cost, native execution or scene physics.

## Boot loader history vs post-boot shader checklist

During cold start, `#bootLoaderProcess` updates about every 100 ms with the
active boot phase label and live elapsed seconds. `#bootLoaderHistory`
(`role="log"`) appends or finalizes rows only when a boot reporter phase starts
or ends (`createBootReporter` in `env/browser/boot-progress.js`). That keeps
scroll position stable and avoids repeating assistive-tech log announcements
while work is in flight. Terminal rows keep measured ms, `done` / `failed`, and
failure text; `runStep.reset()` and `resetBootProgress()` clear the log.

The WebGPU boot plan (`BOOT_PLAN_WEBGPU`, 24) is an upper bound for optional
RHI compilation phases. Ordinary lab scenes may execute fewer reporter steps;
after `Boot · ready` succeeds the host calls `runStep.publishSuccess()` once
(scene still open) to show `100%` / `Boot complete` before hiding `#bootLoader`.
That call only updates the pie and stage labels via `setBootProgress`; it does
not append a history row, bump `phaseIndex`, or run on boot failure/abort.

After RHI create resolves, the optional progressive shader checklist in
settings/HUD (`EngineProgressiveCoreStatus`, relief/pipeline preparation) is a
separate post-boot diagnostic. It polls RHI preparation snapshots, not the boot
reporter history, and may stay collapsed until the core is ready.

## Scoped Release Evidence

Base:5bec32e7640bd99c05d063e8b762a11e143a16d8. Selected changes are ONLY
the two boot helpers, `tests/boot-task-yield.test.mjs`, this reference and its
canonical render-architecture skill link. Experimental primary-tree water,
render-graph, physics and character changes are not part of this backport.

Full `npm test`:1074PASS/0FAIL/1existing explicit GPU skip,1075total.
The new six tests cover scheduler selection, port cleanup, a REAL
MessageChannel task versus microtasks, timer fallback,24boot phases with RAF
deliberately unavailable, and application wiring. `node
native/tools/validate-pro-passes.mjs` and `npm run build` pass.

Independent source review found no release-blocking issue. Its nonblocking
simulated-channel ordering gap was addressed by the real MessageChannel test.
Review itself was not a browser or GPU execution check.

The built HTTPS game was opened in the existing Chrome tab at
https://localhost:4203/ground/?qa=lab-front . Character/room/ball/reflection
image and return to GROUND menu were inspected; console GPU errors0. Observed
background1Hz HUD is NOT a normal-clock FPS benchmark. No cold-start speedup
factor is inferred from this smoke check.

Unchanged local pkg artifacts are the previously verified public physics
package, NOT freshly compiled WASM: JS SHA256
7e0f3121f78e336ff686f3f37df2ad46fab54ccef5fe98185dca6e365c386ebf;
WASM SHA256382378dc8ed9523d2bc035f60110a87ddc56f591a1157bb9587d02a4ccf7d3d0.
They remain untracked and excluded from the source commit. CI retains ordinary
source-keyed physics compilation/cache behavior. Native source is unchanged.

Publication must be checked against the resulting exact commit through the
ordinary deployment workflow, trusted HTTPS build manifest, bundle contents
and live browser. A local build or successful push alone is not delivery.
The broad engine/game goal remains incomplete.
