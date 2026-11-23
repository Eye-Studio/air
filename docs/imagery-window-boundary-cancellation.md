# Imagery window boundary cancellation / local hysteresis

Date: 2026-11-23. Scope: CPU-host fix for stable-adjacent photographic
window request starvation. Not a browser/GPU/FPS acceptance run.

## Policy (shipped in this worktree)

1. `imageryWindowAt(lat, lon, zoom, previous?)` retains `previous` only when
   zoom/LOD matches and `imageryWindowCovers(previous.bounds, lat, lon)` is
   true (longitude wrap-safe). Outside coverage, LOD change, or missing
   previous → immediate fresh plan.
2. `createPlanetImagery().update` keeps a `stickyWindow` parent plan across
   frames; overview height and `dispose` clear it. Pending abort still fires
   on real key change (teleport / leave retention / overview).
3. No timer/sleep-based deferral: retention is geographic only.

## Boundary poses (z7)

Step = `180/128` = 1.40625°. Index flip at `lon = 0.703125°`.

| Pose | lat | lon | fresh key | sticky from west |
| --- | --- | --- | --- | --- |
| West edge | 23 | 0.703125 − 1e-4 | `…/7/127/47` | retained |
| East edge | 23 | 0.703125 + 1e-4 | `…/7/128/47` | retained (still covered) |
| Past west `lonMax` | 23 | west.lonMax + ε | eastward fresh | switches |

## CPU host checks

```text
node --test tests/imagery-window-boundary-cancellation.test.mjs
node --test tests/planet-imagery-window.test.mjs
```

| Case | Expected |
| --- | --- |
| Adjacent fresh keys differ; sticky retains while covered | PASS |
| Alternating edge poses settle one window; no camera-window abort | PASS |
| Leave retention aborts pending; no stale west publish; new key installs | PASS |
| Antimeridian coverage retain + leave | PASS |
| Abort/retry/dispose; overview clears sticky; no late publish | PASS |

## Gaps / open runtime gates

- No live browser, build, CI, deploy, or GPU visual run in this task.
- No measured frame-time / FPS (do **not** claim 3 FPS fixed).
- Nested fetch abort text may still be the generic DOM reason; job
  `pendingAbort` carries `Imagery camera window changed` on real moves.
