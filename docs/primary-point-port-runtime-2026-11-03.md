# Primary Point Port: Ordinary Runtime Smoke

## Source And Packaging

Continues 784e3164 on codex/primary-point-clean-port-20261103.
New env/browser/primary-point-seed-qa.mjs exposes actual resource status and
an idle-only checkbox. Reads are bounded to2Hz, no timer; abort removes UI and
listeners. Only an actually prepared opt-in resource mounts it.
tests/primary-point-seed-qa.test.mjs verifies polling, toggles, rejection and abort.

tools/stage-primary-point-port.mjs stages exact built HTML and hashed app/
character/styles into an existing served dist without changing its normal
entrypoints/build-info/geodata. Preflight refuses path escapes, links, missing
inputs and differing collisions; equal files are preserved. Cicero implemented
it and15temp-directory tests. No server/browser was launched by that worker.
Coordinator reviewed and ran those tests; worker closed.

Full tests2957total/2949PASS/8skip/0fail57.144s, explicit Naga.
Build140.2s PASS, donor784e3164dirty:
app45b540fe4d, charactera19f4a8502, stylesbe87a848e6.
Code-only stage used ROOT/dist assets; this is not a standalone package.

## Executed Browser Evidence

Reused Chrome tab1570324723; browser connection now4 instead of prior3.
Same HTTPS4173 server/content root, no new tab or visible terminal.
Initial geo0/.05/2500m/-70 view had no point coverage and qualifiedPixels0.
Through ordinary geographic camera controls, moved to22.96/.05/2500m,
then1500m, then back to0/.05/1500m without scene restart.

Actual UI status: one source index build, preparationCount1->5, maximum3.1ms,
no preparation failures. The supported view's CPU plan qualified440492pixels;
the final unsupported view qualified0. This count is CPU-plan admission, not an
independent per-pixel GPU witness. Writer and main Trace executed, checkbox
off/on executed, canonical core/reflections ready. Console error list empty.

Evidence: docs/evidence/primary-point-port-2026-11-03/{live-receipt.json,
ocean-fallback.json,off.png,on-moved.png,restored-menu.png}.
Captured images show low-detail desert, not proof of high-quality photographic
relief or numerical image equivalence. Off and moved images are NOT matched
same-timestamp comparison captures.

Overlay at supported view: writer.66ms, Trace1.90ms, direct14.12ms,
Specular26.38ms, aerial producer11.34ms/resolve4.39ms, whole69.21ms (last120).
RAF~1007ms despite visible/focused. These are attribution only, NOT foreground
FPS or a controlled A/B speedup. Idle AFTER exit: RTX3060Ti P8/210MHz/405MHz;
no concurrent clock capture for the displayed pass medians.

## Local Server Mismatch Repaired

Old PID26468, parent27716, served ROOT/dist using ROOT/tools/static-server.mjs.
That dirty checkout lacks the dc851dcf2 coverage propagation already present in
the candidate's source. A newer browser bundle does not update a Node module
already loaded by an older server.

Verified old exact endpoint:
/world-data/terrain-detail/copernicus-point-v1/regions/16/2880/1439.json
returned502/failed. Replaced ONLY identified old listener on4173, retaining
trusted existing LAN PFX,0.0.0.0,ROOT/dist and ROOT permanent point/photo roots.
New hidden PID16564 runs THIS worktree's tools/static-server.mjs.
Verified same endpoint202/preparing ->200/unavailable/reason source-coverage.
Server stderr empty. No fabricated elevation or replacement of global parent.
This uses an existing source fix; no new provider implementation was invented.
Ocean camera UI still explicitly reports absent source coverage (not502).

Browser native-window inspection hit a URL-confidence policy stop in the prior
turn. That turn stopped immediately. This turn recovered via the same documented
tab API; no native-input fallback, restart, security weakening or new browser.
At end, exited the scene, checked errors[], restored public GROUND menu and
marked the same tab for continuation. QA panel retired.

## Remaining Gates

Full goal ACTIVE. No main merge, public runtime promotion or game deploy.
No geometryLOD/framegen/native runtime parity acceptance.
Need same-frame numerical/final-HDR image comparison, continuous movement/
grazing/blend/allAA/rebase coverage and useful controlled whole-frame cost.
Do not repeat unchanged old4km fixed-pose research timing.
Primary Trace is a small share here; do not claim that this alone resolves
the much larger secondary lighting/atmosphere cost.
