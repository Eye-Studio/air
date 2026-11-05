# Guarded Point Angle: Actual GPU Exactness Gate

## Method And Predeclared Gate

Tools-only `point-small-angle-candidate.mjs` changes exactly two calls in the
SHA-pinned pointHeightCoordinate function. For positive x in2^-60..2^60,
normal-or-zero y and abs(y)<=x/32, it evaluates the degree7 odd Taylor polynomial
of atan(y/x). All other domains retain the original atan2. No ordinary factory,
setting, source packet, buffer ABI, root solver or dispatch shape changes.

The candidate is distinct from closed scalar-context caches and point textures;
the preceding bounded history audit found no prior identical polynomial gate.
Its CPU helper is explicitly a round-to-nearest/non-fused ARITHMETIC SCREEN,
not a GPU emulator or portable certificate. Exact-series remainder plus the
loose64u/64minNormal allowance does not certify backend division, contraction,
full coordinate projection, sample ownership or root accuracy. Independent
Peirce review confirmed these limits and requested transition/non-dyadic/adjacent
guard tests, which were added.45,063normal arithmetic cases now exercise the
screen, plus unsupported/edge cases. CPU signed zero is not GPU evidence.

Before GPU work the fixed acceptance was: all four geometry words AND each
ray's query count must match, before timing. Only then run the existing paired
15%component-value gate, with every timed dispatch poisoned/read/checked.
That exactness gate must not be relaxed after observing a mismatch.

`stage-point-small-angle-qa.mjs` authenticates the existing frame75 data and
canonical root sources, uses identical rays with an identity permutation and
changes only the pinned coordinate function plus diagnostic arm ID. It reuses
`captured-secondary-runner.mjs`; optional numeric-word retention now occurs
BEFORE validation, so a rejection retains both complete outputs for diagnosis.
All four staged modules pass Naga. No closed fixed-world benchmark was rerun.

## Actual Browser Result

Same Chrome3/tab1570325110, new private HTTPS4173 QA path, no new tab/server.
Actual NVIDIA/Ampere device,5052captured secondary rays, both complete40,416-word
outputs retained. Four pipelines compiled; validation/uncaptured/device-loss
lists empty and resources retired. Result: NUMERIC_EXACT_GATE_REJECT.

- Both arms3947hits/1105misses,62178field queries; every per-ray query count equal.
- Exactly ONE geometry word differs: distance for row581. No residual, point
  weight or altitude words differ, and no hit is lost or gained.
- Reference1358.4749755859375m; candidate1358.4735107421875m; delta-0.00146484375m
  (1.46484375mm). Both final residuals0.039825439453125m; both50queries.
- Timing intentionally NOT RUN:0checked timed dispatches/rows and empty timing
  arrays. No speedup or regression can be inferred.

This is not evidence that the polynomial is visibly worse, or that every
bounded-error implementation is impossible. It proves THIS source cannot be
promoted through the selected unchanged-word route. An intentional bounded-error
route requires an independently justified composed-geometry/first-root/HDR/motion
quality contract; do not tune degree/guard/fallback merely to hide this one ray.

## Retained Evidence And Reproduction

- `evidence/point-small-angle-gpu-20261105.json.gz`: exact547816B downloaded raw
  JSON compressed to122343B. Retention receipt binds raw and gzip hashes.
- `evidence/point-small-angle-staging-20261105.json`: input/source/runner/page
  hashes and the PREDECLARED gate.
- `evidence/point-small-angle-analysis-20261105.json`: independently checks
  all rows/identity/finiteness/counters/miss geometry and classifies differences.
  Its CLI reconstructs the expected source fixture rather than trusting report
  metadata to authenticate itself.
- Original live download remains in Downloads. Five pinned input files are
  additionally retained outside dist at ROOT/.air-agents/qa-fixtures/
  captured-secondary-frame75, with existing-file hash checking/no overwrite.
  They are diagnostic inputs, not new game geography assets.

```text
node --test tests/point-small-angle-candidate.test.mjs tests/point-small-angle-analysis.test.mjs
node tools/stage-point-small-angle-qa.mjs <absolute-pinned-input-directory> <new-absolute-dist/tests/point-small-angle-qa-name>
node tools/analyze-point-small-angle.mjs <absolute-raw-json> <absolute-pinned-input-directory> <new-absolute-analysis-json>
```

The ordinary app/scene was not modified or built for this prototype. Browser
returned to public MENU/errors0 after the retired probe. Public runtimef5 remains
unchanged; no deployment, native window restart or security change. The original
Earth FPS, NVIDIA startup and full platform/game goals remain open.

Final full Node suite:3573total/3518PASS/55SKIP/0FAIL in58.442s. Six focused
candidate/analyzer tests pass; independent review's missing transition/non-power
and adjacent-f32 cases are included. No portable arithmetic certification or
successful exact-root/value acceptance is inferred from these CPU tests.
