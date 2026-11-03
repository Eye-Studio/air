# Primary Point Whole-Frame Cost

## Outcome

Actual Chrome WebGPU on RTX 3060 Ti: **PASS_BOUNDED_COST**, not game-FPS or
default/public acceptance. The predeclared protocol and immutable evaluator were
committed/pushed as `269f67c88` before the final control was measured. Original
policy remains minimum 5% gain against BOTH controls, maximum 2% control drift.

| Run | Whole GPU median ms | Whole GPU p95 ms |
| --- | ---: | ---: |
| A original | 13.631488 | 14.286848 |
| B accelerated | 12.517376 | 13.3726208 |
| C original | 13.631488 | 14.1590528 |

Gain against each control: **8.173076923%**, 1.114112 ms. Control median drift:
**0%**. Each report has 240 bounded submitted frames, 120 whole-encoder timestamp
samples, timestamp capability available, zero FG/background/upload/cap skips.
No sum of per-pass timings or conversion of background RAF into FPS is used.

## Method And Attribution

Protocol: `docs/primary-point-cost-protocol-2026-11-03.md`. Reused the final efbb
runtime build without another build: app `d4612710ab`, character `7ece3c01cc`,
styles `be87a848e6`. Its build-info says dirty `5f84`; subsequent `7e319` and
`269f67` changes are tools/docs/tests, not a new runtime artifact.
`tools/stage-primary-point-port.mjs` staged slot
`/tests/primary-point-cost-20261103/` on existing trusted HTTPS4173 without
replacing ordinary entrypoints or geodata. No production renderer edits here.

Same Chrome4 tab1570324723, canvas1577x1119, effective primary788x559. Each URL
uses precision QA `planet-shadows`, `planetPrimary=1`, geo22.96/.05/1500m,
pitch-55, geoSun1, framePerf/gpuPassPerf/gpuBurst1, gpuBurstStart=manual.
A/C use `planetPointSeed=0`, the REAL original Trace pipeline without seed
resources; B uses1, not the prepared pipeline merely forced to UNKNOWN.

B's visible status: enabled/live-point-1, 440492 qualified pixels,
preparationCount1, inspections1, sourceIndexBuilds1, preparationFailures0,
preparationFallbackfalse, diagnostic comparisonidle throughout. It prepares the
CPU view once; the real seed writer and Trace run inside the measured encoder.
No poison/comparison/rerender/readback diagnostic was requested during timing.

Before/after DOM records match exactly for normalized URL (only seed removed),
canvas, camera/optics/time, terrain/collision/readiness and imagery attribution.
Source: GLO30 terrain16/2880/1072, accepted relief35/12, ETOPO parent, three
WorldCover prepared layers/LOD13/atlas4.77m per pixel. Raw captures include all
those observed fields; this is not a capture of every packed GPU input byte.

## Reproduction And Evidence

Read-only retained data lives in `docs/evidence/primary-point-cost-2026-11-03/`:
`a-original.json`, `b-accelerated.json`, `c-original.json`, `analysis.json` and
screenshots. Analysis retains SHA256 of each raw capture and a SHA256 condition
key, with source/visible conditions attached. No captured console errors.
Directory-local Git attributes retain LF in these JSON captures so Windows
checkout conversion cannot invalidate their recorded byte hashes.

The pure `tools/reference/bounded-frame-cost.mjs` evaluator consumes three
`{mode, conditionKey, report}` records in original/accelerated/original order.
Replay it against the retained `.report` objects using the common condition key
in analysis.json; it must return PASS_BOUNDED_COST and the table above. Do not
retime this unchanged view or loosen thresholds after seeing a result.

Coordinator verification: 14 focused evaluator/scheduler tests PASS; full
`npm test`:3012total/2978PASS/34optional skips/0fail,49.637s. Assembly checker
PASS is assembly only. No new native execution, shader build or native parity
claim. Both Codex workers completed/closed; Cursor breaker remains in force.
Same browser tab restored to public GROUND menu, errors0; HTTPS PID16564 retained.

## Boundaries And Next Action

Precision QA eagerly prepares Glass; ordinary dry mono Earth already has lazy
primary transmission. Thus this result is NOT its ordinary whole-frame cost,
foreground/game FPS, startup saving, final HDR/all-AA/motion quality, native,
geometric LOD or frame generation. Long fresh-document pipeline creation was
observed; it does not disprove the existing same-document device/pipeline cache.
The accelerator stays experimental/default OFF; public runtime is unchanged.

Independent bounded CPU-source review by Zeno found static QA passes
characterDt0 (`env/browser/app.js:2039`), yet skin baking still runs
(`engine/character/index.js:543`) and `buildShadowBvh()` unconditionally refits
(`index.js:725`, `shadow-bvh.mjs:194`). Raster culling does not suppress shadow
preparation (`app.js:2640`), correctly preserving secondary/light geometry.
Topology caching does not cache posed output; GPU refit also updates poses.
Ordinary positive-delta breathing changes the pose: static-camera/player reuse
alone would be WRONG. Do not optimize only frozen QA to advertise game FPS.
Any unchanged-pose reuse needs exact positions/UV/topology/model-matrix checks,
including render-origin rebasing, and packet-equivalence/invalidation tests;
no CPU saving or LOD implementation is claimed by this source review.

Useful next gate is ordinary moving/AA/final-output correctness of the primary
candidate, using the existing independent-reference and GPU-pair evidence rather
than repeating those closed captures. Base game performance, needed-Glass
compiler cost and the full original goal remain OPEN.
