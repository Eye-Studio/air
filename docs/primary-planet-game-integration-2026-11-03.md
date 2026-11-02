# Primary Planet Game Scheduling / Live Integration Failure Found

## Implemented Path

The existing residency now has `requestSource`, accepting an immutable source
generation without an unnecessary coarse universal cook or GPU publication.
Its source-only demand key is distinct from ordinary mesh demands; both use the
same worker slot, snapshots, coalescing and cancellation. The browser facade's
explicit `primaryOnly` mode delegates relief publication directly to RHI rather
than preparing a universal mesh cohort. No second terrain worker is created.

`env/browser/primary-planet-view-scheduler.mjs` binds accepted relief identity
and RHI source token to one worker source snapshot. It requests exact view
geometry and installs each current result once at an idle boundary. Rendering
never awaits installation. Retired queued results are discarded; falsey install
failures remain explicit, without per-frame retries. Scene teardown drains the
install and worker before RHI disposal.

RHI `describePrimaryPlanetViews` derives body-relative position, forward and
physical FOV from the same f32 values used for the GPU view. The app requests
after building actual mono/stereo views and before presentation. Comparison
mode does not schedule this experiment. Private opt-in is loopback Earth,
framePerf=1, planetPrimary=1, mutually exclusive with old planetMesh mode.
Ordinary public defaults remain unchanged. Status exposes source/view/running
revisions and plan count; retry remains explicit.

## Actual Browser Findings

Used existing Chrome3 tab1570324723 and existing trusted HTTPS4173. Source QA was
staged at `/tests/primary-game-20261103/`, using existing assets and baseline CSS,
not an obfuscated production build. No server/tab/native app was spawned.

First live run failed: `RangeError: Planet seed camera handedness` in encodeView.
The resulting unfinished encoder caused subsequent `describePrimaryPlanetViews`
calls to report `Rigid upload requires idle renderer`. The original fixture's
negative-determinant basis did not cover the actual game's positive determinant.
A QA-only first-error panel now retains the original failure instead of losing
it among repeated downstream errors.

The fix is explicit `allowMirrored` support: retain orthogonality/unit/determinant
guards and the previous default rejection, compile the alternate CW front-face
pipeline only when requested, and select CCW/CW from actual camera determinant.
The primary resource enables it. This does not disable face culling or trust
raster normals. Tests verify both winding selections and unchanged default guard.

The fixed run submitted thousands of actual game frames, reached canonical core
ready, and had zero captured console errors since22:55UTC. The screenshot and
AX snapshot retain the actual partial/night image and readiness/timing state.
HOWEVER the primary status remained `preparing / 0 chunks`: no selected geometry
was installed or rasterized in this game run. The actual seed UNKNOWN pass and
canonical fallback executed. Therefore neither primary-cover GPU admission,
full image acceptance nor a performance improvement is established.

Unpaired UI observations ranged from GPU~10ms in preview to~18ms after core
readiness, with approximately30 presented frames/s and optional reflection
compilation still pending. These are NOT before/after results or target FPS.
Do not repeat the same stalled run without diagnosing source/view revision
churn or planner duration. Expanded revision/count HUD was added AFTER the
captured run; it is source-tested, not part of those archived served bytes.

Exact served app/module/worker/HTML + stage hashes, partial image, fixed-run AX
and console error records: `docs/evidence/primary-game-integration-2026-11-03/`.
The older console record includes earlier failed-run errors; fixed-run-errors
uses an explicit timestamp cutoff and is empty. Final tab returned to QA menu.

## Validation And Remaining Gates

Dalton authored7 source-only/facade tests; coordinator added6 scheduler/f32-view
tests plus mirrored camera coverage. Two old extracted-app fixtures were updated
for the new branch marker and absent scheduler dependency, preserving assertions.
No paid Cursor retries; Dalton is closed. Node tests do not replace the failed
live activation gate above.

Final source/test state:3741tests/3709PASS/32skip/0fail in47.758seconds with
the existing Naga executable enabled. This includes the final revision/count
HUD; only that textual expansion was not restaged into the captured browser run.

```text
node --test tests/primary-planet-source-only.test.mjs tests/primary-planet-view-scheduler.test.mjs
node tools/stage-planet-mesh-live-qa.mjs <existing-built-dist> <server-dist/tests/primary-game-20261103> --source
npm test
```

The source QA stager now accepts a genuine older three-entry baseline without
inventing a built-worker receipt; it bundles the real current worker itself.
The four-entry built-only staging contract is unchanged.

Next: inspect planner source/view/running revisions and cost, stop starvation
without weakening screen-error bounds, then prove an installed positive-basis
cover on actual GPU. Exact view matching still does not accelerate continuous
motion; bounded reuse, per-chunk pass overhead, Everest512leaf failure,
complete shaded/HDR/full-frame cost and clean-main release remain open.
No default/public deploy or native parity claim.

User additions about general screen-error model LOD and proper motion/depth
frame generation are now recorded in platform-parity-goal and canonical skills.
Those remain requirements, not newly implemented or accepted features.
