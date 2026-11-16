# Conforming terrain primary depth diagnosis

Status: diagnostic evidence, not runtime or first-root acceptance.
One depth-only full-RHI pair completed exit0 in292431.880ms, below the unchanged
480s deadline. No deadline expiry. Canonical serial1 and candidate serial2 share
generation1 and512x320 dimensions. Primary depth/normal/color/half-float flags
and all three seed streams were copied into owned bytes before disposal.

Seven synthetic analyzer tests pass. Coordinator then ran the offline analyzer
once against the actual completed pair. It checked source/frame/view/origin,
point-frame identity, exact byte layouts, finite fields, known numeric half
flags and all seed predicates, including material tags and albedo/emission.
The F32 self-dot predicate is a CPU model, not universal compiler equivalence.

## Results

-163840 pixels total;132003 seed-covered (about80.57%),31837 uncovered.
- Covered pixels:130194 final terrain hits,1809 nearer object wins;0 objects
  incorrectly at or behind the seed in this comparison.
- Uncovered pixels:31600 negative sentinels,237 nonnegative hits. All237
  nonnegative depths and normals agree exactly between modes.
- Covered region includes104 canonical negative-sentinel -> candidate-hit
  transitions; negative sentinels are not proof of physical misses.
-132136 shared nonnegative pixels: signed distance delta[-53.632324,54.867676]m,
  RMS2.346305m. Maximum normal-vector difference0.0269058.

These facts distinguish the remaining covered-surface discrepancy from an
uncovered fallback routing error. They do NOT establish which primary root is
physically correct or that the scalar implementation is a reference truth.
Along-ray depth error at grazing incidence differs from radial surface error;
the saved finite13+3 samples cannot settle this comparison or continuity.
The previous LDR horizon differences are therefore not waived.

## Reproduction And Next Step

`node --test tests/conforming-terrain-depth-analysis.test.mjs`

`node tools/analyze-conforming-terrain-depth.mjs <completed-run>/probe <new-output.json>`

No GPU/source queries/restoration in this offline analysis. Raw run remains
in its owned output and versioned42file archive
`docs/evidence/conforming-depth-20261116.zip` (15843921bytes), SHA-256
`d01bdfea26f5ef6858de947b12596f4407047b53b63c92df853fefa43dd0a82b`.
`tools/pack-conforming-depth-evidence.mjs` independently replays the analyzer,
checks terminal/cleanup/source/layout identity and bounds ZIP expansion.
Seven archive-backed tests reject raw corruption and coherent false summaries.
Do not rerun the unchanged depth pair or full performance cohorts.

Next investigate a bounded selection of transition/extreme pixels against the
actual source field and ray definition, preserving source identity and query
accounting. Determine source residuals and competing roots before changing
mesh tolerances or dropping horizon detail. No new whole-mesh census, unbounded
refinement or runtime activation follows from these diagnostics.
