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

Execute actual transformed five-stage transport against a full-rate reference,
using a reconstruction oracle separately from approximation quality. Then test
moving reflected thin details and a matched ordinary Earth view/cost. Do not
publish or enable this from helper/Naga success. The Earth FPS regression and
NVIDIA startup goal remain unresolved; frame generation must not hide them.
