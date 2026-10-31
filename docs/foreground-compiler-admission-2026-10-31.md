# Foreground Compiler Admission

## Evidence And Delta

Previous goal turn was progress: clean fccf ordinary overview-to-fine/full and
menu retirement verified. Full upgrade took546.184s, not accepted performance.
Actual heavy full-bank DirectPrepare37.214s occupied the single compiler before
visible overview Glass finished. See `relief-cohorts-clean-runtime-2026-10-31.md`.
This successor changes host scheduling, not shader mathematics, feature demand,
quality, shader count or the old closed numeric/field/BVH experiments.

## Implementation

`rhi/webgpu-pro-pipelines.js` owns a private serial compiler admission queue.
Leaf jobs only; transport families never occupy the compiler slot while awaiting
children. Queued foreground jobs overtake unstarted background jobs. A full-relief
bank is background while the active source is still overview. Classification is
re-evaluated at selection, rather than fixed before cloud/source publication.

Foreground retention includes whole reflection families (including await gaps),
individual active-bank jobs, cloud upgrades, lazy Glass requests/retries and DOF.
Future full-bank leaves wait until the first actual transmission observation and
current active-image preparation finish. The gate is outside the compiler slot:
foreground jobs can still enter and finish. Newly demanded foreground work is
rechecked before each unstarted background leaf. Already-started WebGPU compiles
cannot be preempted and are drained, not abandoned or restarted.

Negative observation releases scheduling only: it never certifies skipped
rendering. Positive/unknown/error paths still request original Glass. Review found
that the RHI previously forwarded only positive observations; its real callback
now forwards false to `observeTransmission(false)` and ignores late closed-scene
callbacks. Without this wire-up a Ring-free view could starve its full upgrade.

Status explicitly reports queued and waitingFor first-transmission-observation
or active-image. Detail requests remain pending and are not discarded. No deadline
or fixed completion time is promised. With finite feature variants and completed
foreground jobs, the queue resumes background work. Continuous new foreground
demand can delay background work, visibly; no retry loop is introduced.

Stop/abort reject unstarted/reserved work; already-started work drains. No late
pipeline publication after stop. Full-active/default source jobs remain FIFO
foreground work. Browser/native shared shader assembly and layouts are unchanged;
this is browser RHI scheduling, not an implemented native scheduler or parity.

## Verification Status

Independent Codex specialist added9 tests of the actual private queue via guarded
VM-only export injection; production API unchanged. Controls cover priority,
dynamic classification, single concurrency, active-family admission, falsey
failures, callback errors, stop/drain and reserved-but-not-executed cancellation.
Integration tests cover negative/positive/error observations, complete active
Glass/reflection families before full leaves and menu exit while awaiting the
first observation. Actual RHI callback extraction tests cover the missing wire-up.

Research full suite2951PASS/1skip/0FAIL before that final RHI wire-up; final23
focused queue/bank/RHI tests pass after it. Clean successor
59f96e957f87cb8e5ca473f5e8bfe06dfb757ccf has2192 nonasset blobs verified.
Clean final full suite:2630PASS/1skip/0FAIL with actualNaga,55.307s. Build passed
124.6s, app.c293f5bede.js, character.110394ee07.js, explicit clean revision59f.
Code pushed to codex/relief-cohorts-candidate-20261031. Candidate source
directory advances the previous fccf directory deliberately; immutable fccf Git
revision, staged old bundles and old image evidence remain separate provenance.

## Actual Active-Image-First Witness

Same existing Chrome3/replayTab reloaded the separate QA path after confirming
the prior scene was disposed/menu-only. 59f exact HTML/five hashed bundles staged
without changing root assets/build-info or the ordinary route. Versioned receipt
`.air-agents/relief-cohorts-stage-59f96e957f87cb8e5ca473f5e8bfe06dfb757ccf.json`.
Observer adds readiness milestones, not scheduling/rendering changes; its own
passthrough/frozen-transaction test passes.

Ordinary Orbit: create11573.5ms, created15201.9ms, initial overview packet commit
16315.7ms, fine packet prepare17236.8ms. Current source explicitly reports queued/
active-image while current Glass/reflections prepare; real frames continue and
errors remain empty. Reflections ready milestone54215.7ms; Glass ready67204.4ms
(55.631s after RHI create). This is a warm/cache-uncontrolled witness, NOT cold
A/B speedup or foreground FPS. Source remains overview while full is pending.

Actual console ordering: visible GlassSolar10.109s, GlassCompose2.285s, ready
04:57:15.747Z; only THEN full Trace begins at04:57:15.747Z, followed by full
DirectPrepare at04:57:26.883Z. Heavy future leaves no longer occupy the compiler
ahead of the complete current image. This proves order, not bounded driver time.

Saved compiler-admission-orbit-queued and compiler-admission-orbit-visible-ready
PNG/JSON plus console-before-menu in the existing evidence directory. On entering
menu during still-running full preparation, the ordinary menu appears and scene
frames stop at152. No full packet commit occurred before its source was ready.
Final observer confirms dispose159054.9ms/disposed161434.6ms (~2.380s),153 real
frames and no errors. Queued future jobs did not execute after stop; full packet
never committed. Console session release lease1/device1 has pending0/retiredfalse:
RHI retired safely, shared device remains cached rather than falsely "destroyed".
Scene panels removed, menu exit status empty. Browser left in menu, no live GPU
scene/compiler. Menu screenshot/JSON and complete scoped console saved.

Clean offline native cargo check passed8.06s/52warnings; not native GPU execution.
All shell jobs terminal; only existing HTTPS4173 server22468 remains.

No new FPS, native runtime, complete full-preparation duration or production
deployment claim. Earth starting with already-detailed terrain still uses full
sources: this scheduling fix alone cannot solve its per-frame regression or
guarantee one-second compilation. Original full goal remains active.
