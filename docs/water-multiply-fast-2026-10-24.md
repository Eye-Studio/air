# Four-Corner Interval Multiplication

## Method And Contract

`engine/water/occupied-multiply-fast-source.mjs` supplies binding-free
`occupiedIntervalMultiplyFast`; `createOccupiedIntervalWGSL` includes and routes
its multiply wrapper to this helper. The canonical endpoint hull and scalar
arithmetic are untouched. A source reconstruction test pins the entire previous
module SHA256342fe8ff3c56492fc824badf2f9ac5926fd0ac885cf654357719875972c8f80e.

Both intervals must be admitted and every endpoint must be zero or have magnitude
in[1e-12,1e12]. Nonzero products then lie within roughly[1e-24,1e24], so canonical
overflow/underflow preflights cannot reject them. Four scalar products are packed
together, preserving ALL corner extrema. Zero precedes unit identities and
normalizes either signed zero to exact +0. Unit factors remain exact; other
products expand by the canonical4neighbors after checking normal bit margins.
Zero lanes use a harmless normal encoding before integer offsets. Unsupported
inputs retain the full canonical endpoint-hull fallback, including invalidity.

No geometry, leaf width32, range, visit/test budget, nearest/tie policy or
UNKNOWN handling changes. No additional render pass or normal-frame readback.

## Evidence

- Cursor bounded QA worker completed three allowed fixture/page/script files;
  coordinator reviewed/integrated them, adapted the mutant seam to actual vector
  expression spelling and added independent zero/unit expectations.
- `tests/occupied-multiply-fast-gpu.html` actual Chrome/WebGPU:9451cases,
  8126fast/1325fallback, reference/candidate bounds+validity bitexact.8793valid
  f64product enclosures pass;8126fastdomain cases are independently required valid.
  No-fallback clone verifies fast-branch execution. Dropped fourth-product mutant
  is rejected2112times. Both invalid/reversed operands, signedzeros/units,
  gate-adjacent values, binades, subnormal/overflow/NaN/Inf and randoms included.
- `node tools/test-water-component.mjs`:115PASS/0FAIL/0SKIP including local Naga.
- Additional interval/nearest/child checks24PASS; assembly and buildPASS.
  Assembly is not GPU compilation. Existing terrain CommonJS-in-ESM warnings
  remain. Candidate appad8c118485/character482d0daba8, not a clean release.

## Full Scene A/B

Same existing Chrome tab, visible/focused;844x610internal/1689x1221canvas,
pixelScale2,AA/reflectionsON,SSRoff, Hs3m,12.5s fixed, projectedprimary Direct.
Both samples120accepted full serial frames/51of51GPUtimed passes, not displayFPS:

| GPU milliseconds | Baselineff823c3931 | Candidatead8c118485 |
| --- | ---: | ---: |
| Full median |47.18592|39.354368|
| Full p95 |51.0001152|41.435136|
| Wave admission median |25.624576|19.464192|
| Child clearance median |10.682368|8.454144|

Local A/B full-frame reduction16.60%. All6complete linear HDR/GBuffer SHA256
fingerprints match exactly across builds, including waterHDR. Each build's
original/projected comparison also exact. Queue1655/overflow0,6UNKNOWN/140CLEAR/
1509HIT,664complete materials, child319inactive-or-unresolved/2172accepted/
817blocked/2worldMISS retained. Console errors0; actual image inspected.
Raw displayed UI JSON: `docs/water-multiply-evidence/mul-{base,candidate}-{profile,hashes,queue}.json`
and `mul-gpu-oracle.json`. Compaction ordering can vary; do not compare raw queue
sample order as if it were geometry identity. Final display/postoptics not hashed.

Clean selected component export115tests=99PASS/0FAIL/16explicit Naga-unavailable
SKIP; primary115PASS includes Naga. Initial export caught a CRLF-sensitive source
hash test, corrected by normalizing CRLF toLF before reconstructing the source.
Compared against original13fc48d9 blob: normalized contents exactly equal; the
expected342fe8ff hash was NOT repinned. No shader change resulted from this fix.
Selected15paths over13fc48d9, not full dirty primary. Clean imports/tests do not
imply clean game/native/GPU runtime acceptance.

## Remaining Work

39.35ms still FAILS10ms full-frame target. This is a measured shared component
improvement, not full water/game/native/M4/VR acceptance or a public deployment.
Unresolved wave states, live storm/shoreline/wetness, transparency and underwater
remain under the full water contract. Next inspect repeated triangle edge/cross/
dot interval construction and per-query invariant reuse; do not substitute
lower quality, query caps, missing materials or rejected nearest pruning.
Retain clean public723c1f56 and never bulk-overlay dirty experimental host files.
