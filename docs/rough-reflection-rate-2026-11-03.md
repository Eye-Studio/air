# Rough Reflection Sampling Candidate

## Scope And Ownership

Isolated branch `codex/rough-reflection-rate-20261103`, based on main
987bd9b83/public runtime e7cffe995. No host registration, default selection,
new pass, binding, record layout or public deployment. This is approximate ray
sampling, not SSR geometry reuse or frame generation. The private point seed
and fixed-point root exit are absent from this baseline.

`shaders/webgpu/rough-reflection-rate.mjs::applyRoughReflectionRate` explicitly
transforms only dry compact five-stage Specular graphs. Prepare is unchanged.
Expand/local/Solar use one immutable header/base predicate to trace one leader
for coherent 2x2 quads. Compose reconstructs final reflected RGB using compatible
even-lattice samples, retaining each destination's base/mix/fade/atmosphere data.
The 384-byte record, tile extent, resources and dispatch sequence are unchanged.

Identified rough character/sphere surfaces only; rings, water, emitters,
unidentified boxes/planes, incompatible normals/depth/material parameters and
the conservative tile tail remain full-rate. Character reflectivity above .035
also stays full-rate, protecting the current .04 visor even if its roughness
changes. This is a parameter guard, NOT a semantic material identifier. A future
material change must revisit it. Current fabric is .03; roughness alone cannot
guarantee smooth reflected radiance because the existing rough branch traces a
sharp reflected ray. Thin-object loss, bleeding and shimmer remain real risks.

Writer helpers never load neighboring leaf records. Compose copies the traced
leader before interpolation and never falls back to an untraced follower.
Bounds precede header access; all sample eligibility checks precede leaf access.
Helpers are inserted BEFORE compute attributes, not between attributes and entry.
The first real Naga run caught that attribute attachment bug; regression added.

## Evidence

Focused command (set AIR_WGSL_VALIDATOR to the built wgsl-validate executable):

```text
node --test tests/rough-reflection-rate.test.mjs tests/specular-compact.test.mjs
```

Final 20/20 passed after the independent review follow-up, including all five actual production modules and the two
numeric helper modules through Naga. Naga is not driver pipeline execution.
Ordinary pass-assembly validation also passes; it does not select this experiment.

Full suite at that checkpoint: 2913 total, 2884 passed, 28 skipped, one failure
in 40.165s. The failure is ENOENT for the prepared NASA BMNG tiles/manifest.json
in this fresh worktree, not a rendering assertion. No duplicate global asset
download/cook was started. Full suite was not rerun after the review follow-up.

Generate `tools/rough-reflection-fixture.mjs <output-json>` and serve that JSON
beside `tests/rough-reflection-rate-gpu.html` as rough-reflection-fixture.json.
The existing HTTPS4173 server and existing Chrome3/tab1570324723 were reused.
`docs/evidence/rough-reflection-rate-2026-11-03/` stores the actual browser result
and screenshot. The first witness passed 7 cases/two frames/3560 RGBA words,
84 reconstructed followers, max absolute error 3.7536621064759856e-6, errors[].
The final follow-up adds inactive records, depth/identity/reflectivity changes
and the visor parameter guard: PASS 3560 words/33 reconstructed followers,
same maximum error and errors[]. Stored browser evidence is this FINAL result.

The helper fixture uses actual production structs/classifier/reconstruction,
synthetic nonlinear radiance, poisoned initial scratch and preserved leaf data
between changed-header frames. Includes tiny/odd extents, partial capacity and
nonzero tile origin. CPU oracle is separate JS logic. It is NOT execution of
the transformed Expand/local/Solar/mix bodies, a real-scene image or a GPU cost
measurement. Nonfinite-tap fallback is source guarded but not deliberately
exercised by this fixture. No FPS benefit has been established.

Independent Codex Herschel read-only review found the visor guard and oracle
coverage gaps; guard/identity/depth/inactive cases and pre-call immutability
snapshot were addressed. Five-stage numeric integration, poisoned rejected tap
coverage, moving/detail image comparisons and whole GPU cost remain OPEN.
No paid Cursor retry: the documented model-executor breaker still applies.

## Next Gate

The successor below completes the initial five-stage numeric gate. Final added
sphere coverage still needs GPU execution, followed by moving reflected detail
quality and matched ordinary Earth whole cost. No default/promotion from numeric
success. Earth FPS/NVIDIA startup remain unresolved; frame generation cannot
hide those failures.

## Five-Stage Transport Successor

Explicit roughReflectionRate mode in tools/specular-compact-fixture.mjs runs
actual five entries and local/Solar shade/mix, with deterministic external scene
functions. Dry attenuation is identity in this mode only. Default fixture JSON
SHA256 is unchanged:55d3b73492c44c3cd5a714d2cbed37e1be3e886fe75d5d4b829e27401f3e463c.
Compose-only snapshot binding6 exists only in the fixture, not production.
tools/rough-reflection-transport-oracle.mjs independently reconstructs from actual
full-rate GPU prepared bases/final leaves, retaining destination mix, not by
interpolating composed output RGB. Tile-major8x8 over17x13/two changed frames,
partial tails/poisoned initial and reused scratch. Actual ChromePASS1768words,
36 CPU-predicted followers, maxerr3.019943839444039e-8, all5omissions rejected,
errors[]. Maximum difference from full-rate .023952364921569824 is approximation
error, NOT an accepted quality bound or saved-work measurement. Stored actual
transport-gpu-result.txt/transport-gpu.png correspond to that initial fixture.

Arendt independent read-only review found missing eligible non-character sphere
coverage and unselected-overlay acceptance risk. Follow-up adds coherent4x4
sphere region, independent character/sphere coverage requirement, and UNSELECTED
rejection status. Final expanded fixture NagaPASS but GPU run pending: same tab
is compiling baseline, not interrupted for a rerun. Final23targetedPASS including
all10fixture modules +5production modules through Naga. Full suite not repeated
(known missing preparedBMNG pack). No paid Cursor retry.

tools/prepare-rough-reflection-scene.mjs stages exact public app229a0e180e and
characterad414e9e11, verifies content-name hashes and refuses changed runtime.
No build/global asset cook/server/native launch. Own source bootstrap wraps
compact builder before app load; flag0 preserves graph, flag1 transforms.
Candidate evidence REQUIRES selected>0; a URL flag alone proves nothing.
Production asset base remains /; JS module loads use import.meta.url. No browser
evaluate mutation. Existing Chrome3/tab1570324723 live BASELINE:
https://localhost:4173/tests/rough-reflection-scene-20261103/index.html?qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuBurst=1&gpuBurstStart=manual&roughReflectionRate=0
Baseline finished: specularSolarLighting106884ms, no GPU errors. Initial fixed
free view concealed the character, so the existing Free view button was clicked
ONCE to follow the character (button then says Шар). No movement/angle input.
Image captured; actual canvas1577x1119, settings stored. Existing240GPUframes
completed: last120 samples wholeGPU median34.668544ms/p9536.3102208, Specular
7.53664ms/p957.86432, direct5.177344, trace5.832704, atmosphere11.272192ms.
CPU10.6ms; errors[]. See scene-baseline-report.json/settings/image evidence.
This is NOT a speedup, foreground FPS, ordinary startup, or typical gameplay
cost. No candidate result yet. Follow view must be reproduced once after each
fresh precisionQA init, with matching settings/geometry residency/image.

The SAME tab now runs candidate URL (change only roughReflectionRate=1), live
core atmospheric compilation, selected0 so not yet candidate evidence. Do NOT
reload/restart. Once ready require selected>0, click Free view once, save matching
settings/image, run240GPUframes/report. Then final expanded sphere fixture and
return reference if needed for drift. Eager QA Glass warmup is not ordinary
startup evidence. Public runtime remains unchanged.
