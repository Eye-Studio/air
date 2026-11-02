# Exact-Zero City Texture Work

## Status

Research branch codex/earth-night-work-20261102, based on published compiler
fix8570b3d6 and delivery documentation78d8f733. No production shader/default
change or FPS improvement is claimed. Previous goal turn delivered that compiler
fix; this task addresses a separate surface-lighting workload.

## Authentic Source Attribution

Independent Codex worker Halley decoded the existing post-Lighting/pre-Solar
AIRSLF01 frame48/tile5 with the original strict codec and section-hash checks.
Decompressed packet SHA256:
a817897f0069b6094d21f8a22148e322a3cc0d8d02d25caf635a5865584e4d85.
Original evidence: docs/solar-leaf-capture-2026-10-31.md in the research history,
capture commit1a2f557e; this is ONE historical tile, not current whole-frame cost.

65536 records:60484disabled,913sky,4139shaded surfaces.3418gravity leaves and
721other surfaces. ALL3418gravity leaves have BOTH exact-zero cityView and
nightSide: camera height348.3086242675781m; normal-Sun dot.679522513..707633106.
Saved FrameUniforms sunDirIntensity byte160 and camera-height byte236. Layout
384B/record, leaf208/hit240/normal256/gravity296, from validated saved manifest.
Inactive poisoned payload is not interpreted.

3927surface leaves are solar eligible (3418gravity/509other); hit.t medians
1.033853948m gravity and2.060060501m other. Thus removing city texture work
does NOT remove surface atmospheric queries. Counts do not prove milliseconds.
The existing texture function includes atan2/asin/textureSampleLevel/pow.

## Candidate And Gates

tools/candidates/night-city-guard.mjs transforms ONLY the exact canonical
city-emission block: compute cityView first, sample only when BOTH cityView and
nightSide differ from exact zero. Preserve deepNight attenuation, multiplication
order, negative/nonzero inputs and all other shading. No epsilon cutoff.
Finite sampled radiance is required; arbitrary invalid texture/normal inputs
are not made meaningful by this optimization.

GPU fixture will compare actual canonical shadeInternal against the transform,
with deterministic finite external lighting and counted texture stubs. Require
bit-identical nonzero RGB (signed zero is equivalent), expected per-row lookup counts, independent completion and
poison, and omitted/unguarded negative controls. This is numeric/work-elimination
evidence, not actual texture cost, whole renderer/image/native/startup acceptance.
Whole-GPU benefit must precede any performance claim or default promotion.

## Executed Gates And Decision

Coordinator reran5Node tests PASS/zero skips, including actual Naga validation
of SIX complete numeric shader variants (stub/real texture/instrumentation-free
cost, each original/candidate). Actual SAME Chrome3/tab1570325110:

- Stub and actual Black Marble texture:2880rows/8640RGB words, ZERO nonzero
  bit differences,139signed-zero differences.1728original vs756candidate
  lookup calls. Both omitted-dispatch and unguarded-lookup controls reject.
- Actual production sampleNightTexture function, rgba8unorm image and linear/
  repeat/8x sampler in the real-texture run. Other scene lighting dependencies
  are deterministic stubs, not authentic scene geometry.
- Uninstrumented real-texture component order is REFERENCE/CANDIDATE/REFERENCE.
 100retained timestamp samples per arm after16warmup samples;16dispatches per
 timestamp. Median per dispatch .012288/.012288/.012288ms; P95
 .016384/.016384/.012288ms. All post-cost colors match corresponding numeric
 results, fresh per-arm completion/poison/counters verified. Errors[] and actual
 device destruction complete.

Timing is heavily quantized and uses2880authored rows with warm repeated
dispatches, NOT the historical capture distribution, full renderer, isolated
physical GPU clocks or FPS. It establishes NO useful measured component gain.
Do NOT extrapolate these samples into milliseconds saved in the game.
Default promotion is rejected for this performance task. Do not compile a new
full scene merely to retry this unchanged city guard. The costly surface
atmospheric/geometry work remains OPEN; no shader/runtime source was changed.

Independent Halley reviewed source-derived fixtures/tests and the runner.
Its sole timing-label concern is resolved by spelling out reference/candidate/
reference rather than ambiguous C/R/C notation. No concrete runner false-pass/
cleanup finding remained. Coordinator independently reran tests and real GPU.
Raw reports: docs/evidence/night-city-work-2026-11-02/. No production deploy.
