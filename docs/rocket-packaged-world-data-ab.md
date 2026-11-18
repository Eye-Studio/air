# Packaged Rocket world-data A/B (2026-11-18)

## Findings (checkpoint)

1. **Spawn plan** `pointReliefPlan(23,0)` → `terrain/16/2880/1072` (`regions/16/2880/1072.{json,bin}`).
2. **Pre-GPU same-origin proof PASS** (both arms): HTTP 200 + `x-air-world-data:1`, identical JSON/bin sha256 `c1b04e59…`, 1052676 bytes. Prove: `%TEMP%/rocket-packaged-world-data-prove-2026-11-18/prove.json`.
3. **Fixture**: bounded production GET staged to `%TEMP%/rocket-packaged-world-data-fixture-2026-11-18` (shared `AIR_WORLD_POINT_ROOT`); packages not rebuilt.
4. **GPU A/B incomplete**: Cursor timed out. Candidate final results and control partial samples survived.

## Setup

Reuse stage `%TEMP%/rocket-packaged-fairness-ab-2026-11-18T15-15-51-354Z/{control,candidate}` + TEMP harness `rocket-prelude-stage-tools` with allowlisted point handler (`createPointReliefHandler`) — no QA `reliefSourceCohorts`, URL `/ground/?scene=rocket&framePerf=1&gpuPassPerf=1`.

| Arm | HTTP/CDP | Run root |
| --- | --- | --- |
| candidate | 49241/49242 | `%TEMP%/rocket-packaged-world-data-run-candidate-2026-11-18T18-40` |
| control | 49243/49244 | `%TEMP%/rocket-packaged-world-data-run-control-2026-11-18T18-40` |

## Evidence classes (so far)

| Class | Status |
| --- | --- |
| Source plan + fixture integrity | PASS |
| Same-origin JSON/bin + marker both arms | PASS |
| Compile/Naga/rebuild | not run (forbidden) |
| GPU first-frame / relief / reflections / steady | **OPEN** (incomplete comparison) |
| Visual/HDR / deploy | not claimed |

## Final evidence recovered after timeout

The candidate summary in the `T18-50` run records a 9,929 ms first frame.
It rendered single-point relief and requested the pair. Pair trace started
approximately 7 s after enqueue and completed in 7.95 s; directPrepare was
still queued behind active-image work. The pair was never published. Final
GPU median/p95 were 88.60/96.14 ms (120 samples, still single-point); the
cause of that slowdown is not isolated.

The control has partial `T18-50` samples showing the same requested pair
at 125.7 s, but no final summary and a port collision artifact. Do not
compare those samples against the candidate's final interval. Retain the
verified fixture; close the comparison with separate run roots, independently
assigned ports, and phase-matched telemetry before considering promotion.
