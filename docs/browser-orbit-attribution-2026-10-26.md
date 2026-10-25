# Browser Orbit CPU/GPU Attribution

## Implementation

`env/browser/presenter.js` partitions opt-in `measureCpu` presentation into
begin, scene-upload, views and finish-submit. Views includes camera uniforms,
world dispatch, character/rigid composition and per-view finish. Finish-submit
includes post processing encoding and queue submission, not GPU completion.
`env/browser/app.js` forwards the measured phases to the existing frame session.
Four bounded sample rings expose median/p95/count in the framePerf panel.
No clocks, extra GPU commands, shader changes or phase-result allocation when
measurement is disabled. Missing phases are not invented; supplied inventories
retire phases absent in a subsequent skipped frame. Older hosts remain valid.

`tests/presenter-cpu-phases.test.mjs` executes mono/stereo/skip/disabled paths
with a controlled clock, verifies unchanged call order and exact partition sum,
bounded rings, invalid/unknown samples and missing-phase retirement.

## Actual Browser Evidence

Reused Chrome3 tab1570324445, LAN trusted HTTPS4173, ordinary Orbit menu pose,
visible/focus=true. User Rocket4372 and native menu window left untouched.
The rendered viewport screenshot is1689x1275; this is not a matched1280x800
native performance comparison. Settings/time were not frozen across reloads.
All Glass/Specular/Atmosphere pipelines reached ready, fresh console errors[].
Actor, ring ribs, stars and atmospheric limb visible; rib noise remains open.

At published source ddddc1d4, grouped profiling after full readiness (120 samples):
GPU frame54.46ms, Glass43.09ms, Specular6.16ms, Direct2.69ms. CPU present32.55ms.
Stage diagnostics preserve tile-major dependencies but split passes; later120
samples: Glass Prepare6.78/Expand16.35/localLighting8.88/solar8.22/Compose3.28ms.
These medians do not sum to a frame median. Diagnostic pass splitting has cost.

Candidate CPU-phase bundle app.a2ba3db17c, full readiness/120 samples:
CPU begin0.10ms, upload2.20ms, views31.45ms, finish-submit0.10ms;
CPU present36.95ms; GPU54.53ms, Glass43.84ms, Specular5.87ms. Fresh errors[].
This runtime candidate preceded only the missing-phase retirement refinement;
the final refinement has executable unit coverage, not a second full GPU run.
No speedup is claimed. Observed low FPS is still a failed performance gate.

## Next Experiment And Limits

The CPU views boundary, not scene upload or submit, dominates these observations.
Transport loops encode tiles times stages. Test a larger bounded tile policy
against the128x128 control with identical optical math and active capabilities.
Do not blindly use256x256: full3024B Glass exceeds128MiB storage binding limits;
compact1392B fits but increases working set. Respect actual adapter limits and
scratch ownership; test partial/stereo views and stale/omitted-stage controls.
The current profile includes composition, so it does not prove command count
alone explains all views time. Keep both CPU and GPU measurements and image.

Cursor review browser-present-audit-20261025-v1-42ce562f completed125.903s,
exit0/no edits/no violations, isolated exactddddc1d4. Findings were source-only
hypotheses; coordinator runtime ruled out submit/upload as primary CPU cost.
No retry or new server/tab/native process. Full platform goal remains active.

Final checks: full `npm test`1378 total/1363pass/15skip/0fail, targeted presenter
and GPU-timer tests15pass, `git diff --check` clean. QA returned to MENU and
confirmed via actual AX state; native menu and user flight were not restarted.

## Prior Release Delivery

Verified public HTTPS revision ddddc1d46851f1b624bfc232e6e2bc883598315f,
dirty=false, builtAt2026-10-25T20:47:43.299Z, using
`node tools/verify-web-release.mjs https://airengine.tech/ <revision>`.
Actual landing/game bundle bytes and declared UI assets pass. This establishes
delivery of the accepted dry-Glass optimization, not public GPU/FPS acceptance.
Clean local build/manifest also verified at that revision before this candidate.
