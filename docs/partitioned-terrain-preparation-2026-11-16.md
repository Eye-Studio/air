# Partitioned terrain preparation

## One fixed CPU candidate

The existing authenticated10km authored v4 preparation fixture is divided into
one fixed4x4 grid, north-to-south/west-to-east. This is not the live browser
burst's camera/source snapshot. Original createTerrainViewError policy is
retained: .25pixel, .05m minimum,1m maximum, offscreen coarsening unchanged.
There is no new height-field math, source substitution, tolerance relaxation,
seed sweep, retry, GPU work or host activation.

`tools/partitioned-terrain-preparation-probe.mjs` uses the existing adaptive
builder for each tile, with independent source-call counting. The global
250000call/32768triangle allowances are divided equally into15625calls and
2048triangles per attempt. Failed attempts charge their full triangle allowance;
unused shares are not recycled. Eight rounds apply PER TILE, allowing128rounds
in total, not the old single-tile eight-round total. Actual completed rounds,
triangle visits and failed work are explicitly reported.

## Actual result

The one real probe prepared15reference-only tiles,52443calls,2685outputtriangles,
8055successful holdout samples,47completed rounds/9247round-triangle visits.
All successful holdouts remained within their original local target. Tile9
(row2,column1) exhausted its15625call share: four completed rounds, last1062
triangles, no tile/holdout acceptance. It remains explicitly missing.

This improves partial finite-sample preparation, not complete surface coverage.
Many accepted cells use the1m offscreen limit; only57outputtriangles hit the
.05m minimum. Fifteen tiles is NOT94%viewport/ray coverage. Adjacent tile seams,
continuous/first-root accuracy, moving/stereo/source-generation ownership,
raster upload/coverage, shadows/physics and full-frame cost remain unqualified.
No partial mesh is enabled in ordinary rendering.

Receipt: `evidence/partitioned-terrain-preparation-20261116.json`. Six probe
tests validate original fixture authentication, strict policy/budget accounting,
deterministic adjoining parameter boundaries, partial missing output and
immutability. Two independent receipt tests recompute totals, retain failed
work and reject coverage/FPS interpretations. Unexpected source failures throw
rather than masquerading as a safely missing tile.

Next inspect the missing tile's source/refinement demand and then prove seam
and real-view publication/coverage. Do not automatically increase per-tile caps
or repeat a seed sweep. Primary canonical fallback remains authoritative.
