# Rocket ascent glass prefetch A/B runbook (internal QA)

Status: **protocol only**. Feature source `e65f92638` (opt-in
`qaRocketAscentGlassPrefetch`); **not** production/public. Measure on the
**exact same** runtime bundle `409815f2b`. No image/FPS acceptance from this
pair. Do not promote new defaults or a 3FPS fix from these arms.

Canonical method: [skills/air-render-validation/SKILL.md](../skills/air-render-validation/SKILL.md).

## Scope And Sources

- Host gate: `env/browser/app.js` (`shouldUseQaRocketAscentGlassPrefetch`,
  `readRocketGameplayAscent` → `hasConfirmedPadSeparation`).
- Latch: `engine/game/rocket-flight-runtime.mjs` accepted Jolt
  `padContactTouching` **true → false** only (`confirmedPadSeparation`).
- Fire: `rhi/webgpu.js` real frame + core ready + `rocketAscent===true` +
  transmission `unrequested` → `requestTransmission('ascent-prefetch')`.
- Owner: `rhi/transmission-preparation.mjs` first positive `requestedBy` wins.
- Source tests (not runtime): `tests/lazy-transmission-policy.test.mjs`,
  `tests/lazy-transmission-pipelines.test.mjs`.

## Matched Pair (same `409815f2b` bundle)

Loopback Rocket only. Both arms share identical bundle bytes, scene, pose,
camera/follow, graphics settings, relief/point cache, and foreground focus.

Shared query (both):

`/ground/?scene=rocket&framePerf=1&gpuPassPerf=1&lazyPrimaryTransmission=1`

| Arm | Extra query | Expect |
| --- | --- | --- |
| Control | *(omit prefetch flag)* | Lazy glass; no ascent-prefetch latch |
| Candidate | `&qaRocketAscentGlassPrefetch=1` | Prefetch only after confirmed separation |

Preconditions before liftoff compare:

1. Exact point / relief assets **ready** (`reliefState` / point field READY;
   no pending point bootstrap).
2. Document **foreground** + focused; discard background/throttle skips.
3. Core ready; transmission initially `unrequested` / opaque
   `transmissionFallback` until Glass publishes.
4. Comparable pose/cache: same pad view, same warm compile bank, no stereo/
   compare/frame-gen, no settings churn mid-window.

### Record Per Arm (no claims)

Around liftoff (pad contact true→false window ± short steady samples):

- First presented image (PNG + diagnostics JSON); **store only**, no fidelity gate.
- Accepted Jolt contact edge: `padContactTouching` true→false and
  `confirmedPadSeparation===true` time.
- `getTransmissionStatus().requestedBy` (candidate: `ascent-prefetch` if it
  wins; control: later demand reason or still null until view demand).
- Fallback duration: wall time `fallbackRequired===true` / fallback pass active
  until transmission `ready` (or still pending at end of window).
- Frame `gpuFrame` **P50/P95** (and pass-group medians if `gpuPassPerf` labels
  present) from `framePerf` snapshot; raw n and visibility/focus.

## Separate Ordinary Baseline (lazy OFF)

Not part of the pair; do **not** mix into A/B deltas or default promotion.

Ordinary Rocket default (eager glass path): omit
`lazyPrimaryTransmission=1` and omit `qaRocketAscentGlassPrefetch`
(production Rocket remains non-lazy unless explicit loopback opt-in). Optional
control: `lazyPrimaryTransmission=0`. Record the same first-image /
contact / requestedBy / fallback / P50/P95 fields for context only.

## Explicit Non-Claims

- Pair ≠ new shipped defaults; prefetch stays loopback QA opt-in.
- Pair ≠ 3FPS fix; HUD FPS and early preview FPS are out of scope.
- Source/Node PASS ≠ browser/GPU acceptance.
- Assembly/Naga/build success ≠ this runbook.

## Open Runtime Gates

Browser Rocket A/B on `409815f2b`, image compare, ordinary FPS, public/LAN
bytes, and default-policy change all **OPEN**. This document does not execute
runtime, build, or deploy.
