# Glass Scene Menu Retirement, 2026-10-29

## Demo Risk And Change

`env/browser/scene-menu.js` special-cased Glass by calling `location.reload()`
before dispatching the ordinary scene teardown event. This could unload a device
while its asynchronous pipeline work was still pending. It also prevented the
existing in-page menu/serialized next-scene boundary from owning Glass exit.
Source evidence establishes an unsafe path, not the cause of every Chrome hang.

Glass now uses the same immediate menu presentation and `air:return-to-menu`
event as the other scenes. `env/browser/glass-liquid-lifetime.mjs` registers its
idempotent retirement promise synchronously with `EngineSceneMenu.trackTeardown`.
The next scene/landing navigation therefore waits for initialization, pending
work and mapping to settle before resources and the device retire. Already
running GPU compiler work is not cancelled or falsely declared complete.

`env/browser/glass-liquid.mjs` registers this owner before its first await,
removes its status/quality overlays on menu exit, and binds keyboard/pointer/blur
listeners to the host abort signal. Late adapter/device/runtime/view results
remain owned and retired by the existing lifetime. A queued animation callback
still uses the existing stopped guard and cannot submit again. Genuine startup
errors retain their visible diagnostic; UI cleanup is menu-specific.

No water equations, particles, render scale, shader source, native behavior or
scene quality settings change. Explicit R reset still requests a document reload;
this patch fixes menu exit, not every document-navigation path.

## Verification

Executed actual transformed host with mocked GPU endpoints in
`tests/glass-host-startup.test.mjs`: exit during pending device/view acquisition,
late owner retirement, UI removal, aborted input signals, outstanding draw drain,
and rejection of queued frame submissions. Existing pagehide/map/failure controls
remain passing. These are host lifecycle tests, NOT actual GPU driver execution.

`tests/ground-menu-design.test.mjs` exercises real menu DOM for both Orbit and
Glass. `tests/rocket-scene-menu.test.mjs` additionally wires the actual Glass
lifetime to the actual menu on a real EventTarget: immediate menu/no reload,
no next-scene navigation until the late device is retired, then one navigation.
Focused30 tests PASS. Full suite before the final integration-only test:
2412PASS/34skipped/2446total,51.821s; final integration test passes in focused run.

Selective main-based candidate c15c57c09020d30c24f6cd9b6e91d785897cc395,
parent030eb796, contains exactly eight reviewed paths and three host runtime
files. Isolated source1988nonasset blobs verified against Git; normal index
preserved. Clean focused30PASS, full2305PASS/21skip/2326total/49.442s,
build90.9sPASS (app.ef32a58a8d.js, dirty=false). No native or shader source change;
no new native execution claim.

Candidate now serves locally on the one HTTPS4173 listener. Trusted HTTPS
metadata returns its exact revision. Previous030 artifact is retained at
`.air-agents/dist-before-glass-menu-c15c57c0` for rollback. Server exec76776,
node32508,0.0.0.0:4173. Snapshot directory still has its older menu-route name,
but its source is c15 and its dist was moved to root; do not assume its name is
the source revision. Receipt: `.air-agents/glass-menu-release.json`.

Ordinary Glass GPU image/menu/next-scene verification and public delivery of
this patch are NOT yet accepted. Current browser inventory has only in-app/MCP
surfaces, not the existing Chrome tab. Do not bypass URL policy, launch a second
renderer, turn mock tests into runtime acceptance or claim that NVIDIA
compilation/Earth FPS is solved. Main/public remain030eb796; c15 is NOT pushed
to main. Development source milestone e17b8bc1 is committed and pushed.

Revalidation on the next goal continuation: Chrome is still absent from the
current browser inventory (only iab2/mcpapps1); the same live server exec76776
and listener32508 remain active. No restart, competing renderer or release
promotion was attempted. This is the third consecutive continuation with the
same ordinary-GPU acceptance blocker. Reconnection was requested once through
the input panel; no browser protection/certificate changes are needed.

Do not use the wait to promote the closed SkyView experiment: its current
consumer unconditionally samples the table. Omitting only its producer on a
space view would read stale/uninitialized contents. Demand needs a matching
canonical consumer fallback and actual transition/image/total-cost evidence;
no such behavior is implemented or accepted by this Glass candidate.
