# Paired Slab Offsets

## Implementation And Invariants

`engine/water/triangle-slab-offsets.mjs` supplies binding-free paired plane-minus-
origin arithmetic for `triangleIBox` in `triangle-launch-interval.mjs`. Four scalar
additions run together: left=(lo,lo,hi,hi), right=(-o.hi,-o.lo,-o.hi,-o.lo).
Packing near=(lower.x,upper.y),far=(lower.z,upper.w) preserves the two canonical
interval-add endpoint selections. Do NOT substitute a division-style min/max hull.

All input endpoints must be zero or magnitude[1e-12,1e12], origin admitted, BOTH
planes bit-admitted normal-or-zero. Left-zero returns right first (signed zero
preserved), then right-zero returns left, then cancellation returns exact +0.
Other sums expand by4neighbors with normal-bit margins; identity encodings are
replaced only before integer expansion, never before addition. Out-of-domain or
postcheck failure retains the two original interval adds. Reference admission
mirrors the existing triangleIBox origin guard BEFORE negation. Generic canonical
interval kernels are unchanged. Four endpoint widths/validities are retained.

Only two offset calls change inside the box; direction-zero/swap, division,
distances, ranges, nearest/tie policy, leaf32, visit/test caps and uncertainty
behavior remain. Reconstructing both offset/division call replacements still
matches the original triangleIBox SHA2564fd0c932...; nearest exact hash unchanged.

## Actual GPU Failures Caught And Fixed

Initial numeric-only plane gate failed case26: backend subnormal comparison can
behave as zero, while canonical occupiedIntervalExact rejects its raw bits.
Added explicit raw-bit admission for BOTH planes, not a test tolerance waiver.

The next independent enclosure check failed case492/pair1: origin endpoints
1.401298464324817e-45, high plane1.1754943508222875e-38. Negating a subnormal can
flush before generic intervalAdd sees it. The original BOX already rejects
this origin BEFORE subtraction. The standalone helper/reference now mirrors
that precondition explicitly rather than inventing validity for an unsupported
origin. No change to old generic intervalAdd or existing caller behavior.

`tests/triangle-slab-offsets-gpu.html` final actual NVIDIA/ampere WebGPU run:
8944cases,8436fast/508fallback, both output intervals' bounds+validity bitexact
against the canonical adds plus existing box origin admission. Independent
enclosures17310pairs, exact identity checks4428lanes. No-fallback variant proves
fast execution; wrong endpoint mutant rejected5142pairs. Removing plane bit
checks is still caught in16pairs on this backend. That last count is reported,
not a cross-device requirement to flush subnormals. Errors0.

Cursor bounded review completed on proposal/canonical sources, no counterexample
under its listed conditions. It did NOT inspect the eventual helper or execute
GPU. Its mandatory raw-plane admission condition was enforced following the GPU
failure above. Do not present design review as runtime acceptance.

## Full Scene A/B

Existing Chrome tab visible/focused, canvas1689x1221/internal844x610,pixelScale2,
AA/reflectionsON,SSRoff,Hs3m,fixed12.5s,projectedprimary Direct. Each120accepted
serial fullframes/51of51timed GPU passes (not presentationFPS/cold startup):

| GPU ms | Baselinead8c118485 | Candidate882357e585 |
| --- | ---: | ---: |
| Full median |39.518208|32.571392|
| Full p95 |41.6579584|35.2681984|
| Wave admission median |19.628032|15.040512|
| Child clearance median |8.454144|6.356992|

Local matched full-frame reduction17.58%. All6COMPLETE linear HDR/GBuffer hashes
exact across builds; both original/projected comparisons exact. Queue1655/
overflow0,6UNKNOWN/140CLEAR/1509HIT,664complete materials, child319inactive-or-
unresolved/2172accepted/817blocked/2worldMISS unchanged. Console errors0; actual
scene image inspected. Final post/display not hashed; compaction order can vary.
Raw displayed JSON `docs/water-offset-evidence/offset-{base,candidate}-{profile,hashes,queue}.json`
and `offset-gpu-oracle.json` retain settings and adapter evidence.

Selected source checks22PASS including actual Naga default/folded/relocated;
final component suite117PASS/0FAIL/0SKIP after bit-admission hardening.
Assembly/buildPASS; app882357e585/character2cff5594c0. Existing two
terrain CommonJS-in-ESM warnings remain, unrelated to this change.

Clean selected component export117tests=101PASS/0FAIL/16explicit Naga-unavailable
SKIP. Primary117PASS includes local Naga. Selected16paths over15a7a33c include
the new helper/test/fixture/GPU script dependency closure and raw evidence, not
the full dirty host tree. Clean import closure is not another GPU/platform run.

## Open Limits

32.57ms stillFAIL10ms. Full live storm/shore breaking/foam/wetness, transparency,
underwater and native/M4/VR/public acceptance remain open. Component checkpoint
is not a complete playable game snapshot. No public deployment or dirty host
overlay. Next inspect shared triangle/ray invariant construction or a combined
offset/division fast path without weakening reference uncertainty/budgets.
