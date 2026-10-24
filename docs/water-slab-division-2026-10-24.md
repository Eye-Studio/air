# Guarded Slab Division

## Implementation And Invariants

`engine/water/triangle-slab-division.mjs` specializes the point-divisor slab
operation used by `triangleIBox` in `triangle-launch-interval.mjs`. It evaluates
all four endpoint quotients together, avoiding repeated canonical interval
admission/preflight work. It does not change triangles, leaf width32, traversal
order, query distance, work budgets, tie policy or conservative UNKNOWN behavior.

Both input intervals must be admitted. The fast domain is denominator[1e-8,1]
and each numerator either zero or magnitude[1e-20,1e12]. Canonical underflow and
overflow preflights cannot reject this domain. Signed zeros become exact +0;
division by1 is exact without expansion. Other quotients require normal encodings
with eight-neighbor margins; expansion uses sign-correct integer offsets. Zero
lanes use safe normal encodings before offsets, not transient NaNs. Near minima
and far maxima each retain BOTH interval endpoints. Unsupported inputs retain
the complete original reference computation. Invalid still means potential box
overlap, not an invented clear segment.

`tests/triangle-slab-division.test.mjs` reconstructs and hashes the exact original
box function (4fd0c932...), proving the call replacement is the only box change.
The nearest function's existing independent exact hash remains unchanged.

## Verification

- `node --test tests/triangle-slab-division.test.mjs tests/water-triangle-nearest-source.test.mjs tests/water-triangle-interval-launch-source.test.mjs`:
  20PASS, including actual Naga for default/folded/relocated sources.
- `node tools/test-water-component.mjs`:112PASS/0FAIL/0SKIP with local Naga,
  including the new test in the exact dependency manifest.
- `node native/tools/validate-pro-passes.mjs`: assemblyPASS, not GPU acceptance.
- `npm run build`: PASS, appff823c3931/characterda9f7e54d6. Existing two terrain
  CommonJS-in-ESM warnings remain; no claim that this fixes them.
- Actual Chrome/WebGPU `tests/triangle-slab-gpu.html`:8787cases,8289fast,
  498fallback,8385valid f64containment checks, exact reference/candidate bounds
  and validity bits. A no-fallback variant proves fast-domain execution; a
  wrong-extrema mutant is rejected7695times. Explicit reversed/invalid far,
  signed-zero/unit, adjacent-unit divisors and binade boundaries are included.
- Codex numerical source reviewer found no concrete arithmetic bug; its corpus
  coverage findings were addressed before the GPU run. Cursor review timed out
  without a conclusion and is NOT counted as passed or automatically retried.

## Full Scene Evidence

Same existing Chrome tab, visible/focused; canvas1689x1221/internal844x610,
pixelScale2,AA/reflectionsON,SSRoff, projected primary Direct, Hs3m, fixed12.5s.
Route query is retained in both raw profiles. Each sample has120accepted serial
full frames and51/51timed passes. GPU timestamps, not presentationFPS:

| Metric (ms) | Baseline13cf4287d8 | Candidateff823c3931 |
| --- | ---: | ---: |
| Full GPU median |56.590336|47.546368|
| Full GPU p95 |60.096512|50.5970688|
| Wave admission median |31.850496|25.821184|
| Child clearance median |13.598720|10.551296|

Measured full-frame reduction is15.98%; unaffected glass/specular/opaque/sky
medians remain identical at this timer precision. This is one matched local A/B,
not a claim about cold startup, every scene, M4, native or VR.

All6complete linear HDR/GBuffer SHA256 fingerprints are EXACT across builds,
including waterRadiance82380696ca8fd3a80b2df9eb1a8155ebc3b6e401b6f95a94fce9bc2733b3ba72.
Each build's original/projected comparison is exact too. Queue counts retain
1655requests/overflow0, admission6UNKNOWN/140CLEAR/1509HIT,664complete materials,
child319unresolved-or-inactive/2172accepted/817blocked/2worldMISS. Sample ordering
can differ due compaction; do not assert whole raw queue JSON equality.
Browser console errors0; visual scene inspected with the same manual QA overlays.
No final display/post-optics or full-water-quality acceptance is inferred.

Raw displayed UI JSON is retained verbatim in `docs/water-slab-evidence/`:
`slab-{base,candidate}-{profile,hashes,queue}.json` and `slab-gpu-oracle.json`.
QA readbacks/hashes remain manual; no normal-frame readback overhead added.

Selected component tree exported without primary dependencies:112tests,
96PASS/0FAIL/16explicit Naga-unavailable SKIP. Primary112PASS includes Naga;
the clean export is import/test closure evidence, not another GPU run. The
checkpoint selects16paths over21b9b3aa, never the entire dirty primary or its
browser integration. New helper/fixture/GPU script are in the dependency manifest.

## Open Work

47.55ms still FAILS the10ms full-frame goal. Most remaining cost is in the same
two interval traversals. Next inspect repeated per-triangle interval arithmetic
and launch proof reuse, without weakening uncertainty, silently reducing budgets
or resurrecting rejected nearest-cutoff/leaf16/24 variants. Full live storm,
transparency/underwater, shore breaking/foam/wetness and platform delivery remain
open under the complete water contract. This component checkpoint is NOT a
playable game snapshot or production deployment. Preserve the clean public
release723c1f56 and do not overlay the dirty primary tree onto it.
