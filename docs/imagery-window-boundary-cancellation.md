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

## Independent CPU gate (93842266b, 2026-11-23)

Candidate: `93842266bcf95d95da337eb51ebeca6f88f48dcf` (message: Retain covering
parent imagery windows across boundary jitter). Parent
`7fe039f0d28f2c2f56667b5aa49f09bf188fde68`; `main`
(`fa4e4fa11aefb70ba3aeb8c0b49eb8c0bbff88c3`) is an ancestor. Worktree HEAD
detached at this exact commit. Touched sources: `planet-imagery-window.mjs`,
`env/browser/planet-imagery.mjs`, window tests, `website/docs/mechanisms.md`,
this doc. **Not** `detail-imagery-plan.mjs` / `detail-imagery-demand.mjs`.

Focused Node (no install/browser/build/CI):

```text
node --test tests/imagery-window-boundary-cancellation.test.mjs \
  tests/planet-imagery-window.test.mjs \
  tests/planet-imagery-view-host.test.mjs \
  tests/imagery-publication-errors.test.mjs \
  tests/detail-imagery-demand.test.mjs \
  tests/detail-imagery-plan.test.mjs
→ 48 pass / 0 fail / duration_ms 145.6616
```

| Suite | Result |
| --- | --- |
| boundary-cancellation (6) | PASS |
| planet-imagery-window (8) | PASS |
| planet-imagery-view-host (2) | PASS |
| imagery-publication-errors (11) | PASS |
| detail-imagery-demand (11) | PASS |
| detail-imagery-plan (10) | PASS |

```text
node --test tests/public-docs.test.mjs
→ FAIL ERR_MODULE_NOT_FOUND jsdom (node_modules absent). Env gate OPEN; no install.
```

## Public-docs source-link fix (2026-11-23)

`website/docs/mechanisms.md:121` dropped forbidden `../../docs/...` and
`../../engine/...` segments. Retained parent-window wording; kept only the
canonical repo-relative source link
[`engine/world/planet-imagery-window.mjs`](../engine/world/planet-imagery-window.mjs)
(no internal detail link; matches existing manual conventions). Validation in
`tools/build-public-docs.mjs` unchanged.

Shared `jsdom@26.1.0` at
`D:/Air-QA-Temp-20261120/forest-wasm-built-candidate-a51ecd85/sandbox/node_modules/jsdom`
(verified name/version). Same non-destructive junction as 7d74639e → that
sandbox `node_modules` (no install; shared dir untouched; junction removed
after). Not `NODE_PATH`.

```text
node --test tests/public-docs.test.mjs
→ 6 pass / 0 fail / duration_ms 445.6145
```

| Evidence class | Result |
| --- | --- |
| Source (manual link policy) | PASS after repo-relative engine link |
| Host Node / jsdom resolve | PASS (temporary junction) |
| Compile / GPU / visual / FPS | not run |
| Browser / build / CI / deploy | not run |

Planning / first-tile / out-of-coverage (CPU source+harness only): sticky feeds
`detailPack?.plan(parentPlan, view)`; demand/plan modules unchanged and still
PASS. Leave retention: abort `Imagery camera window changed`, aborted west job
publishes 0, new key installs with coverageMask 15; no west key in publishes.
Publication-errors first-regional-tile GPU/upload/compose/cancel still PASS.
Overview/dispose clear `stickyWindow`. Limits: not browser texture, GPU, image,
or FPS acceptance.
