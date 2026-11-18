# Rocket method3 browser default-off/on/off GPU A/B (2026-11-18)

## Findings (runtime)

1. **Bank activation is real on packaged Rocket.** Toggle ON reached
   `Rocket method3 shaders: experimental active.` with Analytic shadow method;
   OFF restored `standard (default off).` Same session, no console errors.
2. **Phase A is not a matched steady baseline.** Capture A HUD:
   `PREVIEW: GBuffer geometry only; canonical core compiling` — GPU med
   **3.28ms** on preview-core passes only. B/C are post-core-ready full Pro
   graphs (Direct/Atmosphere ± Specular). Off→on cost mixes bank arm with
   remaining compile/publication, not bank-only delta.
3. **OFF restore demotes status but not A-cost.** After ON, OFF again keeps
   full-graph GPU med **6.88ms** (vs A 3.28 / B 6.23). Image hashes B≈C lit
   scene; A was dark preview. Method3 checkbox off ≠ unload of published
   Direct/Specular leaves.

Raw: `%TEMP%/rocket-shadow-runtime-ab-2026-11-18T13-17/results/summary.json`
(+ `frame-{a,b,c}-*.png`, phase snapshots). Attempt1 archived under
`results-attempt1-aborted-gpu-cap` (capped `gpuFrame.count` wait hang; stopped).

## Package / bootstrap

| Check | Result |
| --- | --- |
| Staged dist | `%TEMP%/rocket-prelude-stage-2026-11-18T13-02-28-714Z/dist` rev `92e7df988…` dirty, prelude+app |
| Toggle present / default OFF | `#localShadowRocketMethod3` in `ground/index.html`; unchecked; app wires status |
| Prior owned Chrome bootstrap | `%TEMP%/rocket-prelude-validate-2026-11-18T13-03/results` `rocket_raf_seen` reused as pattern |
| This run | unique loopback **48791**/CDP **48792**, one owned profile, static serve only; no build/install/asset copy/user tabs |

## Matched settings (all arms)

`scene=rocket` WebGPU ray free-cam; render **632×352** display **1264×705** scale2;
FOV70; cameraHeight≈406.34m; Analytic; visible+focused; `framePerf=1&gpuPassPerf=1`.
Context diffs A↔B / B↔C: **none**.

## Measured GPU (n=120 timestamp windows)

| Arm | Status | GPU med/P95 ms | Notable passes med |
| --- | --- | --- | --- |
| A OFF | default off | **3.28 / 3.34** | preview: trace 1.57, output 1.38 |
| B ON | **experimental active** | **6.23 / 6.23** | direct-tiled 2.42, atmo 1.57 |
| C OFF | default off | **6.88 / 6.88** | direct 2.49, atmo 1.57, specular 0.59 |

Console errors/exceptions: **0**. Screenshots non-blank; B/C lit vs A preview.
Owned Chrome cleaned (pid gone).

## Evidence classes

| Class | Status |
| --- | --- |
| Source / package toggle | PASS (HTML+app) |
| Compile / Naga | not re-run (forbidden build) |
| GPU runtime + bank status | PASS activation; cost not bank-isolated |
| Visual | PASS captures; no HDR bit-exact gate |
| Measured perf acceptance | **OPEN** — A immature graph; C≠A restore |

## Unresolved gates

- Matched off/on/off **after** canonical-core-ready on all three arms (same pass set).
- Bank-only cost / image witnesses with fixed warm Pro graph; HDR/shadow pixel proof.
- Native parity; deploy; ordinary user-FPS claim; historical Lab method3 pose1 P95 fails.
