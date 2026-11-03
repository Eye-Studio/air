# Ordinary Specular Stage Audit

## Scope And Rejected Hypotheses

Source6045e085, ordinary authored Earth follow camera, current shared dry v3
bank/compact Z1 graph. Prior held ordinary result attributed22.872ms of44.958ms
to Specular. This is a different scene/source from the closed8ccceae2
planet-shadows leaf attribution; no old numeric/kernel trial is being repeated.

Independent Codex Bernoulli inspected transport ABI/dispatch/capability policy
and found no concrete omission. The compact one-leaf ABI and Z1 are ALREADY
active; Expand/local/Solar guard before leaf loads, tile-major dependencies and
borrowed scratch ownership remain intact. Do not reimplement these optimizations
from an older receipt. No files or implementation were produced by that worker.

Coordinator checked canonical shade/sky calls. Directional shadow already tests
local blockers first; shadeInternal skips sunAtmosphereColor for fully occluded
solar contribution. atmosphereDensity uses radial datum height, not a terrain
query. These are rejected source hypotheses, NOT new performance fixes.
Closed SSR, nearest-body/local-prefix, header/context, cooperative and LUT
variants remain closed under their existing receipts.

## Existing Profiler, No New Rendering Code

The existing `gpuStagePerf=specular` switches
`rhi/webgpu-glass-transport.js` from a grouped compute pass to individual stage
passes, keeping shader pipelines, tile order, bind groups and dispatch depths.
`rhi/webgpu.js::framePerfPassLimit` already reserves240timing labels for this
diagnostic. This is attribution only; its full-frame number is not comparable
as an optimization against the uninstrumented run.

Same Chrome3/tab1570324723, existing private built app768aa304f7/
character43490cd5eb, no new tab or build. Initially net::ERR_CONNECTION_REFUSED:
actual port4173 had no listener. Restarted the existing HTTPS script once,
hidden PowerShell27716/Node26468, same port/root/certificate, no TLS bypass.
HEAD of the exact QA HTML returned200 with normal certificate validation.
Server logs: ROOT outputs/qa-https-20261103-102637.{out,err}.log.

## Actual Attribution

The ready ordinary scene completed240 submissions/120 retained GPU timestamps,
no query truncation or captured console errors. Point depth was disabled.
Raw report and image: `docs/evidence/specular-ordinary-2026-11-03/stage-report.json`
and `stage-complete.png`.

| Stage | Median GPU ms |
| --- | ---: |
| SpecularPrepare |0.589824|
| SpecularExpand |14.024704|
| SpecularLighting |0.458752|
| SpecularSolarLighting |8.912896|
| SpecularCompose |0.524288|
| Trace |4.849664|
| Direct |3.342336|
| Aerial produce / resolve |2.424832 / 1.441792|

Instrumented full encoder38.404096ms median/39.652557ms p95. This is NOT a
speedup against the earlier uninstrumented44.958ms. Imagery now reports NASA
500m4/4 rather than the previous fine-photo residency. Exact selectionStable is
FALSE: several submitted basis components changed by a few ULPs, although the
source-frame words and shader time stayed identical. Retain that failed marker;
do not loosen it or use this as a matched cost/quality acceptance gate. Expand
geometry remains the largest observed stage; no extra split is justified for
the cheap boundaries. Resume was clicked afterward; UI reported scene resumed,
console errors[].

## Distinct Fixed-Point Exit Candidate

`shaders/webgpu/global-relief.js::intersectGlobalReliefDistance` now exits MISS
when the relaxed step rounds to the SAME distance. In a finite deterministic
query, current f already failed the tolerance test; reevaluating the same point
cannot accept a crossing or change the retry state. Previously it repeated the
same sample through192/1024 iterations and returned the same MISS. Keep the
`!retryConservative` condition; this is not a larger minimum step, lower iteration
cap, approximate hit or new terrain authority. No ABI/pass/resource changes.

Independent Codex Peirce reviewed control flow read-only. The argument assumes
finite inputs and bit-identical repeated sampling; arbitrary nonfinite arithmetic,
signed-zero generic callers and cross-compiler approximate libm are NOT a formal
portable proof. Actual production callers start at positive0.01m. No broad
numerical-correctness or terrain-regression claim follows from the reasoning.

`tests/global-relief-stagnation.test.mjs` executes production scalar control flow
with f32 distance addition. Actual WebGPU check uses
`tools/relief-stagnation-fixture.mjs` and
`tests/global-relief-stagnation-gpu.html`:36 synthetic finite fields, v1/v3/v4,
positive/negative constant, root and thin ridge, three bounds. All36 root outputs
match bit-for-bit, poisoned outputs are overwritten, errors[]. Stalled cases
reduce193/1025 samples to1, eliminating4480 SYNTHETIC calls in total. This does
not establish the frequency of stalls or a frame-time saving in ordinary Earth.
Evidence: matching `fixed-point/gpu-report.json`, `gpu-result.png`, fixture JSON.

Canonical source pins in directional/single/overview and two existing tools are
updated for this explicit two-line change, not relaxed. Solar's historical SHA
oracle is retained by strictly removing only that exact new block before hashing;
it must not relabel old GPU measurements as measurements of the changed source.
First full test run caught24 dependent source-pin failures; after repair the
full2943 tests report2935PASS/8skip/0fail45.975s with the existing Naga validator
enabled. Production assembly passes. Web buildPASS108.3s, app333bf1c1ad/
character83569e9f4c; cargo check offline gl-nativePASS28.30s (52 existing warnings).
Build is explicitly dirty6045e085 plus this patch, not a clean release revision.

## Changed-Source Ordinary Execution And Image Limit

The same Chrome tab loaded the staged built entry with scene=earth/framePerf=1/
gpuPassPerf=1, without the point producer or stage profiler. Ordinary authored
Earth reached core ready, atmosphere ready and reflections ready/idle/idle;
Jolt geographic terrain owner, same relief35/12 directory and NASA4/4. Captured
console errors[]. Evidence: `fixed-point/stage.json`, `ordinary-execution.json`
and `ordinary-execution.png`. Exited to menu afterward; no extra tab/server.

IMPORTANT visual review rejects this as a quality/performance comparison: the
follow camera is compressed near/inside the helmet, with strong temporal blur
at the automated approximately1Hz presentation cadence. The earlier unchanged
`stage-complete.png` ALSO shows a helmet-filling close-up. Thus the14ms Expand
attribution is real for that workload, but NOT representative of a normal wide
Earth gameplay view or proof that planetary geometry dominates every view.
No matched shader-guard cost or image-equality gate has run. Do not deploy this
candidate based on synthetic call savings or call the Earth regression fixed.

Next inspect existing follow camera collision (`env/browser/app.js::
resolveFollowCameraPosition` currently accepts minDistance but never uses it,
and obstruction can shorten to0.02m), then establish an ordinary unobstructed
view before further whole-frame attribution. Do not force the camera through a
wall just to meet a boom length, or rerun the same helmet view under a new name.
Root guard remains an isolated candidate until real-source/whole-cost gates;
no default release, native gameplay or cross-GPU acceptance inferred here.
