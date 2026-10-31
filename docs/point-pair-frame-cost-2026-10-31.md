# Point-Pair Fixed-Frame Cost: Default Rejected

## Actual Matched Gate

New candidate point-pair-v3-v4 is NOT the already completed single-point-v3
trial. Sourcee123e8047138f119939f9094d0376900bf9b9fe2, clean build/staging
from point-pair-relief-host-2026-10-31.md. Existing Chrome/server reused, no
new window, duplicate server or compiler restart. No shader edits during runs.

Candidate/full/candidate, same planet-shadows fixed daylight/camera/objects,
height348.3m/presentation1577x1119/pixelScale2/upscalerON. Same real packetv3,
fine2332816/point2695220, four photo layers; specular/atmosphere ready, clouds
off, glossy/indirect idle, no generated frames/errors. Each submitted240frames
and retained120GPU timestamps for the whole encoder and every required pass.
No truncation, skip, throttling or upload-busy samples. This is NOT game FPS.

Before the full control result, release bounds were declared: BOTH candidate
medians <=full*1.02 and p95<=full*1.05, plus exact display RGB ROI. The analyzer
enforces these bounds; they must not be relaxed after observing the result.

| Mode | GPU median ms | GPU p95 ms | Expand ms | Solar ms |
| --- | ---: | ---: | ---: | ---: |
| pair first |47.775744|49.482957|8.257536|11.206656|
| full control |46.956544|48.762061|8.192000|10.944512|
| pair reverse |48.168960|49.676288|8.388608|11.337728|

Candidate medians are1.7446%/2.5820% SLOWER. Tail bounds pass, but median
acceptance FAILS. Result FAILcost: do NOT default-enable the pair source for
v3-only scenes or rerun unchanged. Startup/correctness wins do not override
this failed frame-cost gate. Both candidate images and the control are EXACT
over1974357decoded RGB components in ROI{x0,y310,w847,h777}. This is JPEG
display parity, not lossless HDR, hidden actor/whole image artistic acceptance.

Separate30-row clocks per run include P0/P3/P5 and graphics up to1905/1920MHz,
memory7001MHz. Clocks were unlocked and not synchronized per frame. This limits
generalization but does not waive the declared failure. Reflection-ready
milestones221819.7/497932.5/216374.4ms are observations, not paired cold-start
speedups. Initial startup remains far too slow. All scenes retired through
Menu; source cleared, no remaining compiler or rendering scene.

Retained raw reports/states/JPEGs/clocks/retirement and analysis:
docs/evidence/point-pair-frame-cost-2026-10-31/. Analyze with
tools/analyze-relief-runtime.mjs <directory> <revision> point-pair-v3-v4.
Eight analyzer tests reject missing samples, mismatched state/data and image/
cost failures. The CLI exits nonzero for this actual FAILcost result.

## Material Next Step: Schema-Adaptive Banks

The rejected method kept the two-window-capable shader active even for v3.
Adaptive selection instead uses already validated single-point-v3 for v3 and
point-pair-v3-v4 ONLY for v4. No shader arithmetic or solver changes. This is a
different host-policy method, not a renamed retry of the failed forced-pair
case. It must not borrow the failed pair-v3 frame result as v4 acceptance.

engine/terrain/relief-source-capability.mjs adds mutually exclusive adaptive/
pointPair options. Browser relief-source-policy.mjs returns one frozen
{capability,mode}; app resolves it once and retains legacy/point-pair/adaptive
through initial preparation and stale commits. Explicit loopback/framePerf/
cohorts gating remains; use reliefPointPair=adaptive for the new LOCAL mode.
Ordinary/public stays full. No public default or deployment changed.

RHI tests cover source/data v3->v4->v3 and actual mocked pipeline-bank reuse:
single->pair->single->pair compiles pair once, then reuses both banks. Current
feature-demand catch-up and full-source absorption remain intact. Focused63
tests PASS; source review found no concrete blocker. Actual adaptive live/cache,
representative v4 whole-frame cost/image, native and public acceptance are OPEN.
Do not repeat the completed forced-pair-v3 C/R/C or old single-point fixed gate.

Final full suite2751tests/2750PASS/0fail/one opt-in GPU skip,86.84s. The first
run exposed10 old VM fixtures missing the newly registered policy API/hostname;
both harnesses now import the real policy and21 affected tests PASS. Assembly
and offline Cargo check PASS (existing warnings). These checks do not prove
adaptive browser runtime behavior. The currently staged e123 artifact predates
the enum/adaptive integration; a fresh clean build is required before live QA.
