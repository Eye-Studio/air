# Same-Query Required Parent Reuse

## Decision

Research only; no browser/native/default integration or deployment. Numeric
component gate passes, but the small measured root-component gain does not
justify another cold full-scene build now. No whole-frame/FPS improvement is
claimed. Do not repeat this unchanged fixture or promote from the call count.
A future integration needs actual ordinary fractional/blend caller frequency
and a material projected contribution before seven-field/moving/cost gates.

This is different from already public exact-weight-one parent elision: the
field really needs the parent at fractional/zero weights, then the same local
blend-bound branch may sample that identical height again. Carry the evaluated
value plus explicit validity only inside this invocation. No previous-ray,
previous-step, temporal or geographic cache. Weight-one field results do not
fabricate a parent: the local branch retains its original lazy fallback after
all reach early-outs. Original root, steps, bounds, height samples and ABI stay.

The separate idea of precomputed exact 4x4 node summaries was rejected before
implementation as a repeat of the CLOSED specular-point-summary runtime trial
(65.83/65.93/65.93ms). Do not rediscover it under a different pass name.

## Implementation

tools/candidates/point-parent-reuse.mjs exports reusePointParent. Its input is
the measured exact-parent-elision transform after the old fused single-v3
source. Whole-function hashes, markers, unique ranges and repeated-use guards
reject stale input. Only pointFusionField, pointFusionLocalTrace and
globalReliefTraceSample change. Field returns vec3f(field,parent,valid); scalar
field outputs and unrelated functions/layouts stay identical. Non-directional
local lat/lon computation is moved into fallback. Directional variants retain
the live ll because parentERPDirectionalTrace consumes it later.

tools/point-parent-reuse-source.mjs builds a paired instrumented numeric kernel
and TWO separate uninstrumented cost kernels. Cost modules contain exactly one
arm, no parent counter or paired work. Each invocation sums the same32 cyclic
real rays and writes root bits plus invocation completion marker. The existing
real-terrain stager has a new explicit point-parent-reuse profile; old profile
semantics and their validator tests remain covered.

## Actual GPU Evidence

Existing HTTPS4173 server and Chrome3/tab1570324723 reused. Final URL was
/tests/point-parent-reuse-real-20261103-v3/. No new server/native window/tab.
Real prepared513x513 Copernicus Moscow/Alps inputs, hashes verified, actual
ETOPO/fine parent loader and production scene-buffer owner.357 rays per site,
714 total; root bits, direct field bits and all four direct trace tuple words
equal. Per site267 exact-one,40 fractional,50 zero weights. Actual hits/misses
296/61 and301/56. Root parent calls6585->6391 and4433->4281,346 total avoided.
Direct trace reuse witnesses40 and14. Console/GPU errors[].

Same device and source,16 samples per arm in eight ABBA sequences,32 root
queries per invocation,357 invocations per dispatch. Two warmups. Final cost:

| Real field | Original ms | Candidate ms | Change |
| --- | ---: | ---: | ---: |
| Moscow | 46.661632 | 45.940736 | -1.54494% |
| Alps | 28.246016 | 27.262976 | -3.48028% |

These are full dispatched ROOT COMPONENT times, not scene times or foreground
FPS. Inputs are stratified real-field rays, not an ordinary reflected/Solar
frequency capture. Actual ordinary directional variants were not GPU-tested.
Pipeline creation here was cached (~5ms), not a cold startup comparison.

Independent Codex review found an initial timing-owner weakness: it poisoned
outputs only before warmup and checked only the final buffers. Retain initial
reports as limited evidence, NOT final timing acceptance. Final helper
tests/helpers/point-parent-reuse-cost.mjs poisons before EVERY dispatch, copies
that output AFTER the timed pass, checks all root bits against first warmup and
all completion markers BEFORE recording the timestamp.34 dispatches verified
per site. Independent rereview found no remaining issue in this bounded fix.
Pure validator poison/mismatch and owner-wiring tests cover the failure mode.

Raw final/initial reports, DOM, screenshot, three exact WGSL gzip archives and
staged-file SHA256/length manifest: docs/evidence/point-parent-reuse-2026-11-03.
The tab was returned to the real public GROUND menu; workload/device disposed.

## Checks And Limits

20 focused tests PASS including Naga on six actual affected production module
variants plus paired and two cost kernels. Final full Node suite2993 total,
2965 PASS,28 skipped,0 failures,133.107s (concurrency2, no explicit skip filter).
Initial full run failed ONLY because this research worktree lacked
the existing prepared NASA tiles manifest; an explicit junction now reuses the
verified ROOT asset directory. No redownload, skip filter or source-asset edit.
Logs: coordinator outputs/point-parent-reuse-tests-20261103.log (initial) and
point-parent-reuse-final-tests-20261103.log (final).

No runtime source/RHI resource/host/scene/settings changed. No web package,
native build or new deployment is required for this tools-only research gate.
Public runtime remains c11360f41 / successful deploy41656713330. Base Earth
performance, NVIDIA cold compilation, native parity, LOD, frame generation and
the full original goal remain open.
