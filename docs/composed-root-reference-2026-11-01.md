# Composed Field First-Crossing Reference

Implementation is workbranch-only in
`.air-agents/release-validation/single-point-cohorts-main`, not main/public.

## Why This Changes The Next Action

The prior Vulkan field bracket established signs at5228/5300m, not the first
root. A pure point-core reference cannot adjudicate this witness: its local
point-coordinate y is already negative at5228m. Treating it as point-only would
ignore the parent after the blend and produce a false acceptance claim.

The captured allocation also contains5158961floats, while the logical v3 data
ends at2958429. Qualification of the entire allocation correctly rejects an
exact-length packet. The diagnostic now validates/slices that logical extent
while retaining the WHOLE storage hash. No production uploader changed.

## Implementation

`engine/terrain/interval-root-reference.mjs::findFirstFieldBracket` performs
bounded front-to-back traversal without a global monotonicity assumption.
Only strictly positive interval bounds retire a prefix. Earlier unknown/tangent/
budget intervals cannot be skipped to select a later root. Field/bound callbacks
must describe the same stable continuous field; malformed values/errors reject.

`tools/candidates/witness-composed-field-reference.mjs` owns/qualifies samples
and constants, combines the actual fine602 ERP and point513 bilinear grids,
point edge weights, outside-point parent and rationalized radial altitude.
It admits only segments entirely within the actual fine window's weight1
domain. Coarse/fine seams, poles, parent2/v4 and explicit terrain masks reject
or remain outside this reference's scope. There is no invented flat parent.

Existing outward f64 algebra and stored-frame projection bounds are reused.
Grazing radial coefficients are enclosed BEFORE introducing the parameter;
independent coordinate boxes would lose the important dot-product cancellation.
Bilinear corner fractions/complements, parent coefficients and edge weights
use interval arithmetic. Pure-core selection uses coordinate inequalities,
not rounded smoothstep equality. atan2/sqrt widening remains heuristic libm
coverage, NOT a formal continuous IEEE certificate or GPU-f32 execution proof.

`tools/solar-witness-point-reference.mjs` uses authenticated AIRSOL resources,
retained source/caller verification and exact direction bytes. It retains two
CPU biased-origin reconstructions and explicitly does NOT call either an
observed GPU normalize result. `bracketAfterPositivePrefix` never advances the
proven prefix: a valid signed bracket can widen only the unresolved suffix.
Returned width and requested-tolerance compliance are explicit; a wider bracket
must not be reported as meeting the requested resolution. Units are ray
parameter; physical width additionally multiplies the retained direction length.

## Actual Result

Reproduce from this candidate without a browser/server/build:

```text
node tools/solar-witness-point-reference.mjs docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz 5400
node --test tests/interval-root-reference.test.mjs tests/solar-witness-point-reference.test.mjs
```

Actual serial232/pixel346,202 input capture SHA860b304c4b7cbe91f35326d9c7383e06fd42a0e094e2a9421b231f2418ca56d6.
Logical relief SHA43e4817471b409aed519ca0523c38bb5e46a099668a10fcff4a54b3bd6285c64;
whole storage SHA519d28be7a3c31e33187fc7bc103aa76b52ce3f398157f6a0c8a71ea8189251b.
Both CPU origins yield the same conditional first-crossing enclosure:

- Strictly positive prefix through5260.346862010954.
- Crossing enclosed in[5260.346862010954,5260.3568620109545], width about.01.
- Scalar endpoint fields+8.3963e-6/-4.5467e-6 for the f64 origin.
-67intervals,28positive retirements,1459source cells including suffix check;
  no source/interval budget exhaustion.

The retained narrow GPU return5228.134765625 is BEFORE that continuous zero,
but its independent field value is positive and below the original.05m field
tolerance. Tests pair this with the retained GPU report's capture/input hashes
and completion marker; they do NOT turn the tolerance-band return into an exact
zero. The older GPU-f32 bisection5260.230469 differs by about.12m in ray parameter;
this reference does not certify GPU-f32 continuity or waive that distinction.

This supports the known canonical cap1024 false-MISS diagnosis in this stored
continuous model, including the preceding nonmonotone point/blend region.
It does not adjudicate every changed HDR pixel, other callers or the whole
planet. No shader/render default, source bank, tolerance, cap or public runtime
was changed, and no FPS/compilation speedup is claimed.

## Verification And Open Gates

14focused tests pass: multiple crossings, earliest uncertainty, tangencies,
bounded work, ownership/errors,1105dense actual-ray containment samples,
independent concentric-sphere point/parent roots, source-domain rejection and
authenticated actual capture/retained narrow GPU identity. Dense sampling is
a negative-control check, not a substitute for continuous enclosure assumptions.
The initial synthetic analytic test omitted its camera-relative frame; fixed
the fixture through the actual producer's renderOrigin API, not the assertion.

Full Node run3076total/3046PASS/30skip/0fail61.716s; final14focused after the
additional retained-report identity assertions pass871.9ms. Independent Codex
review found/hardened interval fraction/constants/pure-core and wide-bracket
reporting gaps, then found no further concrete issue in that delta. Review did
not execute GPU. No new browser/native/compiler test or deployment was needed
for diagnostic CPU-only code. Raw report: docs/evidence/composed-root-reference-2026-11-01/reference.json.

Next: use this bounded oracle for the known intentional geometry correction,
then check additional Solar callers/views and total frame cost. The old rawHDR
FAIL remains historical evidence; do not silently waive thresholds or repeat
unchanged captures. Ordinary/default/native/public admission and the complete
original engine/game/world/water/VR/Rocket goal remain OPEN.
