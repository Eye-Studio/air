# Shadow Geometry Same-Owner Live Gate

## Method Declared Before Capture

Local-only fixed `qa=lab-front`, `framePerf=1&gpuPassPerf=1&characterShadowGeometry=1`.
One foreground browser tab, one RHI owner, unchanged shader/resource bank and
actor mesh. No concurrent build/test workload during capture. Existing precision
QA fixes camera, scene seed/daylight and disables handheld/DOF/frame generation;
this is not every production effect or Earth acceptance.

Generic = A, static geometry = B. Four non-overlapping blocks in A-B-B-A order;
switch through the real checkbox and allow >=240 scene frames before the first
capture after switching. For the two B blocks leave >=240 additional scene frames
between captures. Each exported ring contains the last120 samples per metric;
first120 frames after switching are warmup, not retained timing. Raw GPU samples
arrive asynchronously and are not frame-paired to CPU samples; report independent
distributions, never add medians or infer latency from HUD FPS.

Compare pooled240 samples/arm. Predeclared decision: the shadow CPU-stage median
must improve >=5%; CPU total, GPU frame and scene-interval median and p95 must
not regress >5%. This is a bounded non-regression gate with declared tolerance,
not proof of a 5% whole-frame speedup or permanent device performance. All blocks
must show foreground/visible, CPU BVH active,120 CPU/GPU samples, actor drawn,
no skipped scene frames and complete expected GPU pass inventory. Inspect errors
and image separately. Failure leaves the production default unchanged; no
automatic tuning/repeat to rescue the same candidate.

The capture button's `usable` flag only checks minimal local readiness. It is
NOT the statistical/quality gate and does not attest that every recorded sample
was foreground. Retain actual state observations and raw JSON. The download link
retains at most8 captures, so memory is bounded and no network upload occurs.

## Implementation And Current Limits

`env/browser/presenter.js` exposes detached chronological samples only through
explicit `snapshot(document, true)`. Normal snapshots and non-profiled users
do not allocate/export raw arrays. Ring wrap/reset/nonfinite rejection and
scene-session retirement are tested. `env/browser/app.js` mounts the switch and
download only behind the existing strict loopback opt-in; scene teardown removes
the panel and its abort-scoped listeners. Generic/GPU backend paths are unchanged.

The separate bounded Codex review inspected active Expand/Solar closures and
the rejection index. No genuinely new source-supported shader candidate was
identified; no repeated GPU rewrite or paid Cursor retry was started. Source
inspection is not hardware cost attribution or an Earth performance fix.

## Actual Result: Live Gate Failed

Actual final built artifact: `app.ed05d06dad.js` SHA-256
`ed05d06dad1a8f437198d12353efe4a9495aec584ad24dc31abc69f9d6c124dd`,
character `06c2af66f0`, CSS `be87a848e6`. Existing HTTPS host staged it at
`tests/shadow-geometry-ab-20261105-v2` without changing the ordinary entrypoint.
Normal build passed (158.7s; prebuild had already passed in the first build).
Full final Node suite3431/3376passed/55skipped/0failed,63831.221ms. Initial run
had11 failures from two extracted initRHI VM fixtures missing the newly explicit
QA flag; they now supply false as normal hosts do. No guard was weakened.

One actual foreground tab1570325110, fixed Lab, canvas1577x1063 (not necessarily
internal ray resolution), full expected9GPU labels. Blocks A/B/B/A captured at
scene-frame counts3053/3789/7678/3776 respectively; switching resets counters.
The two B rings are separated by3889frames, so no measured samples overlap.
Each block has120raw samples/metric, charRaster==sceneFrames, charCulled0,
no foreground/background skips and usable=true. No error logs. Image showed
the rear actor and ground shadow; not a front-material or all-pose quality gate.

Pooled240samples/arm, Type7 quantiles (milliseconds):

| Metric | Generic Median | Geometry Median | Generic p95 | Geometry p95 |
| --- | ---: | ---: | ---: | ---: |
| CPU shadow BVH | 4.1000 | 3.6000 | 5.2000 | 4.9200 |
| CPU total | 8.9000 | 8.5000 | 11.2000 | 11.7050 |
| GPU frame | 7.471104 | 7.471104 | 7.933133 | 7.929856 |
| Scene interval | 9.9000 | 9.5000 | 12.3150 | 13.5050 |

Shadow median12.20% lower, CPU total4.49% lower, GPU unchanged. However scene
interval p95 regressed9.66%, beyond the predeclared5% tolerance. LIVE GATE FAILS.
Do not waive the tail gate, quote this as a shippedFPS gain or repeat/tune the
same workload merely to obtain a passing run. This bounded result does not prove
the CPU kernel intrinsically causes every scheduling tail; it prevents promotion
on the available evidence. Keep default OFF. Earth/native/public gates remain open.

Raw downloaded JSON is retained verbatim at
`docs/evidence/character-shadow-live-ab-20261105.json`; recomputed distributions
and gate at `docs/evidence/character-shadow-live-ab-20261105-summary.json`.
Download observation timed out and reset the CUA kernel, but the actual78592-byte
file was independently found in Downloads and parsed with all four ordered blocks;
no capture or benchmark was repeated. Reacquiring the same browser4 failed as
unavailable. Last known tab is the local QA view, generic mode; menu restoration
was not verified after connection loss. No browser restart/native input bypass.
