# Prepared Box Ray: Not Promoted

## Result

Per-query box-ray preparation is numerically equivalent in the tested cases but
does not provide a substantial full-frame performance improvement. It was
removed from engine/shader integration. Do not count this as a new accepted
speedup or production release. Preserve the prior slab/multiply/offset work.

Candidate is diagnostic-only in `tests/triangle-prepared-box-candidate.mjs`.
It derives the original box and offsets with checked unique source seams, caches
origin low/high, absolute direction and numeric admission/negative/zero flags.
Four vec3 fields have64B WGSL layout; actual register use was NOT measured.
Preparation occurred once after authenticated origin creation, then both node
and triangle box tests used it. Axis-local admission BEFORE zero and early misses
are retained; global invalid-axis precheck would change behavior. Prepared
offsets remove only redundant fast-path origin admission; full fallback stays.
No reciprocal approximation, geometry, budgets, distances or traversal order change.

## Verification And Controls

- Independent Codex source follow-up reviewed the implemented generator and
  integration, no source findings; not GPU/performance proof. Reviewer closed.
- Actual NVIDIA/ampere WebGPU `tests/triangle-prepared-box-gpu.html`:8779cases,
  original/prepared box booleans equal,5263clear/3516potential-overlap.
  Includes signedzeros/subnormals,NaN/Inf, noncanonical valid7/0xffffffff and
  invalid/reversed intervals. Two independent invalid-axis order expectations
  pass. Wrong2u/4u flag comparison mutant rejected1591times; global-admission
  order mutant rejected once by the same early-miss witness.
- Final diagnostic-only rerun after moving candidate out of the engine passes
  the same cases/errors0. Actual dispatched shaderSHA256:
  758aca7a61a27e52000a365af62a8f132711be96f729b07895828261fd7086cc.
- Independent checked inverse still restores exact nearest function historical
  hash eac032326a252b7708a78e82de5e56c75cc966a714a87a836e79f65566704ad9.
  Default/folded diagnostic source Naga pass. Final component123PASS/0SKIP with
  local Naga. Assembly and candidate/restored builds pass; terrain ESM warnings
  remain. Build/assembly are not GPU or all-platform acceptance.

## Full Scene A/B/A

Same existing Chrome tab visible/focused, canvas1689x1221/internal844x610,
pixelScale2,AA/reflectionsON,SSRoff,Hs3m,fixed12.5s, projectedprimary Direct.
Each measured window120accepted serial fullframes/51of51timedGPU passes:

| GPU ms | Baseline882357e585 | Candidatea2f24ee803 | Candidate repeat | Restored881db6ff5a |
| --- | ---: | ---: | ---: | ---: |
| Median |32.210944|31.981568|31.555584|32.342016|
| p95 |34.0197376|34.1737472|33.161216|34.0819968|

Nominal differences about0.7-2.4%, not a substantial demonstrated improvement.
First candidate p95 is worse; no confidence interval/cross-device result claimed.
An initial restore window overlapped CPU tests and was discarded, not used in
this table. The retained restored window ran without those checks.

All6COMPLETE linear HDR/GBuffer SHA256 fingerprints match across baseline,
candidate and restored builds, including waterHDR. Each original/projected
comparison also exact. All retain1655requests/overflow0,6UNKNOWN/140CLEAR/1509HIT,
664complete materials and prior child counts; console errors0. Image inspected.
Final display/post optics not hashed. Raw displayed UI JSON retained under
`docs/water-prepared-evidence/`: `prepared-{base,candidate,restored}-{profile,hashes,queue}.json`,
`prepared-repeat-profile.json`, `prepared-gpu-oracle.json`.

## Restoration And Next Work

Engine interval module, nearest/launch shader factories and their two source tests
exactly match8f30fc50 after newline normalization, not just selected samples.
Restored character module2cff5594c0 matches baseline. No active engine import of
the diagnostic candidate remains. No normal-frame counters/readbacks added.
Only QA/dependency manifest/evidence/note changes belong in this checkpoint.

Selected clean component export123tests=105PASS/0FAIL/18explicit Naga-unavailable
SKIP; primary123PASS includes Naga. Exact18selected paths over8f30fc50, no engine
or shader paths staged. Import/test closure is verified, not a clean playable
game snapshot or a second GPU run.

32ms stillFAIL10ms; all full-water, platform and public delivery gates remain.
Next measure actual box versus post-box triangle-candidate work before another
micro-optimization. Examine hierarchy/immutable-geometry certificates rather than
blindly retrying rejected generic nearest cutoff, axis precheck or leaf16/24.
Any new range-pruning design needs stronger retained proof and negative controls;
do not silently weaken the current generic UNKNOWN contract.
