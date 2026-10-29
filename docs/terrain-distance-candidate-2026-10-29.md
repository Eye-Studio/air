# Scalar Local Terrain Candidate: Rejected

## Decision

NO ordinary browser/native admission and NO deployment. Full original goal
remains active; Earth frame cost and NVIDIA cold compilation remain demo risks.
The new source is isolated in `tools/candidates/terrain-distance.mjs`, outside
ordinary shader discovery. Do not repeat this completed compiler pair.

The previous goal turn was progress: main5e765b6e was published and ordinary
public Earth full readiness/image/errors/menu acceptance completed. This turn
tested a different concrete hypothesis, not a retry of closed atmosphere LUT,
cooperative, header, any-hit or split-stage trials.

## Hypothesis And Exact Method

Local terrain scalar/visibility queries still enter the normal-bearing triangle
DDA, even though only distance is consumed. The candidate derives three scalar
functions from the actual canonical local/scene/atlas functions, removing only
triangle normal reconstruction, normal conversion and nearest normal selection.
All root formulas, triangle order, DDA traversal, tie/min/max tests, payload and
directory validation remain canonical. Normal-bearing callers are unchanged.

The scalar gravity-body wrapper and boolean optical-depth occlusion consumer
use the derived path. No new GPU buffer, layout, sample count, resolution or
quality setting. The source projection fails closed on changed anchors rather
than maintaining another hand-written intersection algorithm.

Codex Darwin separately reviewed directional-shadow body-query removal and
found a counterexample: a receiver material normal can face the sun while its
biased ray enters the body. Positive diffuse incidence is not a body-MISS
certificate. No such elision was implemented. Read-only/source-only review;
worker completed and closed, no GPU/process ownership delegated. Cursor was
not retried after the recorded provider failures.

## Executed Evidence

- Focused five tests PASS, including actual Naga on the numerical fixture and
  12 dry/wet, clear/global Glass/Direct/Specular consumers. Canonical triangle,
  normal-bearing trace and terrain floor functions remain source-identical.
- Initial real GPU gate:12376 bit-identical finite root comparisons over14
  flat/ridged, sphere/global, v1/v2 scenarios. Deliberate MISS and omitted-pass
  controls both failed as expected. Synthetic geometry, not real DEM/image/FPS.
- Real full-relief dry GlassSolarLighting pair, same tab/device/layout/1104B
  stride, sequential jobs: canonical88221bytes/103168.9ms versus scalar
  87281bytes/140067.0ms, errors[]. About35.8% WORSE in this cache-uncontrolled
  pair. Smaller source does not demonstrate a compiler/runtime improvement.
- Exact modules and results retained in
  `evidence/terrain-distance-2026-10-29/production-compile*`.

The first already-loaded compiler job used the existing runner URL
`/tests/scene-body-compile-gpu.html`; it completed before any navigation.
Dedicated reproduction is now `/tests/terrain-distance-compile-gpu.html` via
`node tools/stage-terrain-distance.mjs`, with its own fixture names. Do not
repeat it without an actually changed implementation.

Extended actual GPU gate completed:12376 bit-identical finite distances PLUS
12376 equal visibility decisions, errors[]. Both baseline normal-bearing and
candidate scalar paths execute actual shared geometry, not mocked roots.
Full worktree Node suite:2368PASS/31skip/2399total,0fail,57.653s. Focused actual
Naga checks were run separately because the ordinary suite skips opt-in Naga.
Neither makes this rejected compiler candidate eligible for the demo.
Public/main remains5e765b6e; no public FPS fix is claimed. Same browser tab was
returned to the public menu; all compiler/test/worker jobs are terminal.
