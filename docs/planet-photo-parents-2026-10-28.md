# Planetary Photographic Parents

## Diagnosis And Implementation

Dynamic WorldCover regions previously requested fine tiles only, with prepared
coarser annual tiles available just around a finite catalog. Fine-source nodata
elsewhere exposed NASA500m immediately. This is a real hierarchy gap, not a
reason to sharpen or invent photographs.

`engine/world/detail-imagery-demand.mjs:planDetailImageryParents` now requests
real WorldCover parents about two levels coarser, covering the FULL detail atlas
rectangle. It reuses the geographic demand planner, including canonical date
wrap and actual provider latitude coverage. Parents fill remaining space in the
existing eight-layer budget, never duplicate existing keys or evict fine tiles.
At minimum zoom, outside source coverage or without sufficient capacity, the
genuine NASA parent remains. This is not a promise to fill every nodata pixel.

`env/browser/streamed-detail-imagery.mjs` includes these parents in one atlas.
Acquisition prioritizes verified residents, then missing fine photos, then cold
coarse parents. Publication is always restored to geographic coarse-to-fine
order. A stalled/failed parent cannot hide good fine photos; existing explicit
retry, verified decode,64metadata/64failed windows and16bitmaps remain bounded.
Complete prepared regions retain their existing offline policy. No extra GPU
pass, binding, atlas, shader compile or per-frame composition was added.

A second executed repro found that different visible tile sets could share the
same quarter-tile atlas key. A wider view then retained an incomplete old atlas.
The streamed key now includes ordered layer identities. Bounds can stay stable
while membership changes; unchanged membership still reuses its resident atlas.

## Evidence

- Geographic tests cover42lat/lon combinations and25interior points each,
  date seam canonicalization, source edges, deduplication and the layer cap.
  Fine-before-parent acquisition, coarse-to-fine publication, parent failure/
  retained-fine/missing-only retry and the old-key regression execute. The old
  key test failed before the fix. Focused32PASS, full2238total/2237PASS/1skip/
 0fail53.342s. Browser module-only bundle936852B PASS, not a full release build.
- Actual trusted local service produced permanent parents10/1518/352 and353:
 400507B/437487B, verified receipt SHA,512square,141878/161797covered pixels.
  `source-receipts.jsonl` retains identities. Files live under permanent
  assets/world/imagery/esa-worldcover-2021/on-demand-v2, not disposable cache.
- `node tools/verify-photo-hierarchy.mjs docs/evidence/planet-photo-parents-2026-10-28`
  reads actual four fine/two coarse PNGs and NASA parents, verifies photo receipts
  and uses the production planner/pure compositor. At512square,29513pixels
  changed and21789fine-nodata pixels received genuine coarser photographs.
  `fine-only.png` and `hierarchy.png` were inspected. Large missing regions and
  radiometric seams remain visible; final photographic quality still FAILS.
- Final exact staged source ran in the SAME browser GPU fixture after the prior
  ordinary compiler REALLY finished and exited through menu. It uses actual
  local metadata and six actual Himalayas PNGs; only the second metadata
  response is forced502. First fine photo published before failure. Explicit
  retry ->6ready/7metadata/6PNG requests, no first-image refetch; request trace
  shows all four fine photos before both coarse parents. Eight GPU atlas
  publications/512host yields/7314.6ms whole fixture, errors[]. Production
 64samples/192channels/maxerror0.0134545, all192datum-invariant; static post
 0of256differences, forced DOF/history192/185changed. Not ordinary/FPS/native.

Evidence directory: `docs/evidence/planet-photo-parents-2026-10-28/`.
Actual source fixture is `tests/planet-detail-sampling-gpu.html?globalProgressive=1`;
stage with `node tools/stage-planet-imagery-qa.mjs` against the existing server.
The read-only CPU verifier needs actual prepared geographic assets; it does not
start downloads itself or silently substitute fixtures when they are absent.

## Release And Open Gates

The previous8035b1a0 ordinary four-photo scene reached reflections ready before
leaving it; `planet-compositor-task-2026-10-28/himalayas-full-ready-ax.txt` records
that terminal compiler state. Its~1Hz RAF/GPU~72ms are not controlled FPS.
New source0eb925b0 normal build completed124.0s, local appfa259aaa86/module
810cc9f2ae, dirty due parked experiments. Actual SAME-tab ordinary Earth then
installed SIX WorldCover LOD12 layers/9.54m N-S, camera GLO30 active and Moscow
Jolt mesh/waits0 retained, atmosphere ready, errors[]. Screenshot/AX inspected
and saved as ordinary-six-layer.*, ordinary-errors.json. Soft/nodata regions
remain; final quality FAILS. Reflections still compiling at capture, no FPS win
or controlled cold timing claimed. Preserve that live compiler.

Public predecessor d26731c4 is now delivered and verified:
docs/planet-terrain-release-d26731c4-2026-10-28.md. Deploy40608280707 TERMINATED
SUCCESS; do not rerun it. New hierarchy is not yet public at this checkpoint.
After fresh main/ancestor/path review, promoted successor322f1835 normally to
main. New Deploy40619050885/build122588306719 is confirmed in_progress on
fsaint-vps-2. Poll this exact job, inspect dataset cache reuse, then check actual
public322f1835 bytes/data/ordinary behavior. Do not restart it or send manual
Telegram cards; its normal pipeline owns the notification.
Native still lacks the planetary data owner described in the native-gap ref.
The full original goal and quality/coverage/ordinary/public/native/FPS gates stay
OPEN. Neither more layers nor filled CPU pixels prove finished whole-world data.
