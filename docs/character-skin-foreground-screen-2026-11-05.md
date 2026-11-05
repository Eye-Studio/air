# GPU Pose: Foreground Cost Screen And History Blocker

CORRECTION: the history-blocker conclusion below was too broad. Existing GPU
preparePost already cuts ordinary real-frame RGB after rejection. The audit
omitted that downstream consumer. Actual mono/stereo recovery passes; the real
generated-shift/latch defects and fix are documented in
`docs/admission-history-recovery-2026-11-05.md`. Do not follow the historical
CPU acknowledgment/serialization suggestion as a required repair.

## Material Delta

This is the existing GPU skeletal pose plus GPU refit candidate, NOT a retry
of the closed refit-only Earth default gate. It additionally borrows raster
position/normal streams, removes raster pose uploads and computes only the CPU
headlamp normal. Full CPU positions/contact/bounds remain authoritative.
No production code, default, shader, compiler flags or tolerance changed here.

Previous 2026-11-04 live observations had ~1008 ms RAF and could not qualify
performance. This new existing-tab observation has visible/focused foreground
frames, 120 samples per label, no skipped/throttled/background/upload-busy frames.
It is a useful NEW cost screen, not another standalone authored-kernel test.

## Actual Same-Owner Lab Observation

Existing trusted HTTPS/server/Chrome tab1570325110 only; source bundle
`app.630981fa5a.js`, character `06c2af66f0`. Exact source hashes and derived
read-only DOM observations: `docs/evidence/character-skin-foreground-screen-20261105.json`.
Loaded normal menu then Lab with exact `framePerf=1&gpuPassPerf=1&characterGpuSkinning=1`.
Five arms use the real `#characterGpuRefitAB` handler, no navigation or model
reload between them. OFF restores full CPU normals/uploads before raster;
ON restores GPU skin/refit when healthy. The handler requests a motion reset.

| Arm | Scene frame | CPU median/p95 ms | GPU median/p95 ms | Present median/p95 ms |
| --- | ---: | ---: | ---: | ---: |
| GPU1 |21803|4.30 / 5.20|7.73 / 8.39|8.35 / 9.20|
| CPU1 |25332|10.00 / 15.02|7.41 / 7.93|11.10 / 16.52|
| GPU2 |35370|4.40 / 6.33|7.93 / 8.45|8.30 / 10.21|
| CPU2 |42925|9.50 / 11.92|7.47 / 7.93|10.60 / 13.11|
| GPU3 |60746|4.40 / 5.82|7.93 / 8.45|8.30 / 9.91|

CPU raster pose upload median0 in GPU arms, .60/.50 ms in CPU controls.
CPU BVH median4.30/4.25 ms only in CPU controls. GPU skin/refit stages exist
in all GPU arms; skin medians round to0 at timestamp resolution, NOT free work.
Actor back/opaque authored texture/floor shadow inspected, errors empty.
GPU control restored ON before exiting Menu; no live GPU scene left running.

Limits: rolling120 samples, no raw frame timings, idle animation/physics and
exposure not frozen, no whole-input identity/HDR pairs, render extent/adapter
identity not independently recorded in this run. This does NOT waive the
earlier Earth2% encoder guard or certify a default, all poses, stereo, movement,
rejected-frame recovery, native, VR, Earth or100FPS target. GPU time increases;
do not sum CPU/GPU medians or call the transfer free. Default stays OFF.

## Independent Source Review: Submission Is Not Acceptance

Harvey (Codex, read-only, now closed) checked live toggle semantics and the
remaining history gate. No paid Cursor retry under its existing breaker.
The following is a SOURCE counterexample, not an injected GPU runtime result:

1. GPU rejects candidate frame B and preserves displayed/post history A.
2. `env/browser/app.js` commits `commitPresentedPose`, camera/spheres and per-eye
   motion history after submission, without B's combined GPU admission result.
3. `engine/character/index.js::commitPresentedPose` advances CPU previous
   positions/model/view state. The GPU pose owner uploads those CPU previous
   positions on its next encode; it has no accepted-pose history authority.
4. The status monitor is sampled every250 ms and can skip busy slots. A transient
   rejection need not notify CPU before valid frame C is submitted. C can use B
   as previous correspondence while the retained display/history is still A.

Once a failure notification arrives, the existing fallback does request a motion
cut/full CPU normals. That does not prove a reset happened BEFORE C. Synchronous
encode failure already exits before host commits and is a different case.

Next implementation must give combined admission authority over pose/model/view
correspondence, not sampled telemetry. A transaction with per-frame acknowledgment
and no dependent temporal submission until resolution is a correctness reference,
but naive per-frame CPU readback serialization must NOT be sold as a performance
solution. GPU-owned accepted pose/per-eye transform metadata could avoid that
stall; it needs actual design, implementation and rejection/recovery tests.
Do not simply enable the candidate, disable temporal effects, keep stale host
matrices, or reset only when the sampled monitor eventually reports a failure.

No code/tests/build changed or rerun in this documentation-only continuation.
Earlier kernel/status tests remain evidence for their own scopes, not this host
rejection history. Full project goal and primary Earth GPU/startup remain open.
