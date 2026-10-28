# Shared Progressive Planet Photo Acquisition

## Diagnosis And Change

The regional source had per-tile publication/retention, but the GLOBAL
WorldCover loader still resolved every metadata entry before decoding any PNG.
A stalled or failed neighbor therefore hid good global photographs. Independent
Codex Dewey tests also reproduced a separate bug: rejecting a GPU/upload/
compositor publication callback after the first Swiss image incorrectly latched
a provider failure. Initial-parent rejection and genuine source failures behaved
differently. The worker changed only its test file, then was closed.

`env/browser/progressive-photo-source.mjs` now owns the shared acquisition
protocol for both providers: readiness validation, bounded response reads,
backpressure, verified decoding through the existing pack, per-tile progress,
ready-entry retention, failure latch and explicit retry. Atlas/GPU publication
stays exclusively in `planet-imagery.mjs`; the adapter does not own GPU resources.

`streamed-detail-imagery.mjs` retains only provider selection/planning, source
metadata and ordered layer composition. Global prepared and remote layers stay
in the geographic coarse-to-fine plan order. Regional/global identical ERP keys
remain separate source roots; all image packs keep the shared16-bitmap LRU.

## Invariants

- At most8requested tiles/load,64verified metadata entries/provider and64failed
  windows/provider. SHA/size/512-square checks still precede ready-entry caching.
- Decode and publish each available tile before requesting its next missing
  neighbor. Initial prepared layers publish before remote preparation. Genuine
  global/NASA parents remain under missing coverage; no extra surface or atlas.
- On camera movement, retained tiles publish before missing edge requests even
  when the geographic plan lists the new edge first. Returned layers preserve
  original plan order. A corrupt cached image does not hide a good cached
  neighbor; acquisition stops before new requests after a retained-image fault.
- A source failure or view-work deadline retains acquired images and exposes
  partial state/retry UI. Blocked plans reload only verified retained entries;
  they do not recook failed neighbors every frame. Explicit retry reuses ready
  metadata/bitmaps and requests only the missing data.
- Actual camera cancellation and owner disposal MUST reject, not publish partial
  success. The external cancellation signal is distinct from the internal210s
  work-budget signal; conflating them would drop verified images on timeout.
- Publication callback rejection is NOT acquisition failure. It propagates the
  identical error, without poisoning provider state or starting another request.
- Existing response16KiB/PNG2MiB/decode20s limits,3..30s backpressure and the
  bounded shared backend admission remain unchanged. No shader/ABI/physics edit.

## Evidence

Final Node/Naga:2227total/2226PASS/1skip/0fail52.239s. Focused63PASS includes
global HTTP502/404 neighbor stalls, exact ordered partial retention, no repeat
IO, explicit missing-only retry, publication errors, camera cancellation and
deadline distinction, disposal and metadata/failure bounds. Independent worker
initially found3failing regional publication cases; all11of its tests now pass.
No paid Cursor retry was launched after the provider health breaker.
The final three controls cover cached-first movement, geographic output order
and isolation of a corrupt cached neighbor. Final browser module bundle passes
esbuild (936103 bytes); this is not ordinary runtime acceptance. The preceding
normal local build completed at c6304140 (dirty), app16b3acf4cc; it predates the
last cached-first scheduling refinement and is not a clean release artifact.

Reused actual local trusted-HTTPS browser tab1570324445, AFTER its ordinary
reflection compiler finished and the scene exited to menu. No new tab/server/
native restart or expensive whole-game shader trial. Executed exact staged
source fixture `planet-detail-sampling-gpu.html?globalProgressive=1`:

- Uses four REAL geographically matched WorldCover z9PNG assets, NASA parents,
  production compositor/texture owner/material sampler. Only metadata readiness
  is adapted to inject the second-tile HTTP502; it does NOT prove real backend
  outage recovery or ordinary game behavior.
- First good tile reached GPU publication before the failed neighbor request;
  partial state remained visible. Explicit recovery then reached4ready tiles
  with exactly5metadata requests (one failure) and4PNG fetches. The first image
  was never downloaded twice. Two partial publications,6total detail uploads.
- Actual64samples/192channels, max linear error0.0014644; datum invariance192,
  coarse/disabled controls145/132changed. Production post static0differences/
 256half components; forced DOF/history192/192changed. Uncaptured errors[].
- Full AX/error evidence: `docs/evidence/planet-progressive-source-2026-10-28/`.

## Final Build And Successor Scene Check

The exact final adapter1c8795cf was restaged and rerun in the same actual GPU
fixture: PASS with unchanged numeric/control counts and errors[]. Captures
`global-final-gpu-ax.txt` and `global-final-errors.json` distinguish it from the
preceding source checkpoint. Normal build tool then completed127.2s, builtAt
2026-10-28T00:57:53.427Z, app336a230aeb/module1cb5a16aae/stylesbe87a848e6.
This is a dirty local build because unrelated parked shader experiments remain;
it is not a clean production artifact or deployment.

A successor same-tab view requests Himalayas27.9881/86.925 at datum12000m,
while the actor stays Moscow55.74/37.62. IMPORTANT: this run accidentally uses
`qa=planet-space`, which causes `app.js` to await `ensureReflectionPasses()`
before applying the geographic view and requesting the first frame. Its boot
warmup is NOT ordinary game startup latency or geographic source latency.
Actual trace10.261s/directPrepare69.801s/atmosphere16.891s completed; the current
live glassPrepare warmup must not be interrupted/restarted just to change URL.
The scene image/remote camera data are still unverified. After it finishes,
verify the image and leave through menu, then use `scene=earth` without `qa`
for ordinary startup. Earlier ordinary Alps captures do not contain this QA
parameter and retain their original, separately bounded acceptance scope.

## Release Boundary And Open Work

The active Deploy40608280707 is STILL source d26731c4 and does NOT contain this
new adapter. Do not cancel/restart that expensive confirmed-live build to ship
this refactor. Verify its exact public result first, then publish another
accepted milestone. The new source passed focused/full and controlled real-GPU
gates; normal bundle and ordinary/public/native/FPS acceptance are separate.
This neither expands source coverage nor fixes cold-provider/network speed,
source radiometry, secondary ray cones or whole-planet final quality. The full
original game/render/native/water/VR/physics goal remains active.
