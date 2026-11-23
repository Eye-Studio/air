# Imagery window boundary cancellation (CPU host repro)

Date: 2026-11-23. Scope: verify whether `planet-imagery.update` aborts
pending IO immediately when `plan.key` changes at adjacent photographic
windows. Policy/runtime unchanged. Not a browser retry issue, GPU image
gate, or FPS claim.

## Findings (source)

1. `engine/world/planet-imagery-window.mjs::imageryWindowAt` is pure
   `(latitude, longitude, zoom)` with **no** previous-window / hysteresis
   argument. Adjacent poses across a tile-index boundary yield distinct
   `plan.key` values.
2. `env/browser/planet-imagery.mjs::update` (approx. lines 266-268): while
   `pending`, if `pendingKey !== plan.key`, calls
   `pendingAbort.abort(Error('Imagery camera window changed'))` and
   returns without starting the new key. Abort is advisory for in-flight
   workers; the host does **not** auto-restart after drain.
3. Existing hysteresis lives elsewhere and was **not** duplicated:
   `engine/terrain/point-relief-demand.mjs::pointReliefPlan(lat, lon, current)`
   retains the prior cell within ~0.0375°, and
   `engine/terrain/relief-camera-residency.mjs` uses that sticky point plan
   plus pixel-footprint enter/exit bands. Planetary photo windows have no
   equivalent sticky plan.

## Boundary poses (actual `imageryWindowAt`)

Zoom 7 step = `180/128` = 1.40625°. Longitudinal index flips at
`lon = 0.703125°` (col − 0.5 integer crossing near 0°E).

| Pose | lat | lon | key |
| --- | --- | --- | --- |
| West edge | 23 | 0.703125 − 1e-4 | `imagery-window/7/127/47` |
| East edge | 23 | 0.703125 + 1e-4 | `imagery-window/7/128/47` |
| West hold | 23 | 0.303125 | same as west |
| East hold | 23 | 1.103125 | same as east |

## CPU host checks

Focused Node test (run once after harness fix):
`node --test tests/imagery-window-boundary-cancellation.test.mjs`
→ **4 PASS / 0 FAIL**, `duration_ms ≈ 97` (CPU host only).

| Case | Result | Evidence class |
| --- | --- | --- |
| Adjacent keys flip; no imagery hysteresis vs point-relief | PASS | source + CPU plan |
| Alternating edge poses while IO gated: abort reason observed; publish/residency stay empty across rounds | PASS | CPU host |
| Interior hold reuses residency; single cross + hold installs new key | PASS | CPU host |
| Pending cross aborts once; drain leaves no activeKey; post-hold admits east | PASS | CPU host |

Repro mechanism: alternating realistic adjacent-boundary cameras churn
`plan.key` under a single pending job → immediate `pendingAbort` → drained
job suppresses publish (`desired.key` / aborted guards) → no `activeKey` /
`coverageMask` until a later `update` holds one side long enough to finish.

## Gaps / open runtime gates

- No live browser, build, CI, deploy, or GPU visual run in this task.
- No measured frame-time / FPS (do **not** infer 3FPS from this host churn).
- Nested `readTile` fetch abort reason is often the generic DOM abort text
  because the child controller is stopped with `lifetime.signal.reason`; the
  camera-window string is on the job `pendingAbort` (asserted via AbortController spy).
- Policy fix (photo-window hysteresis or deferred cancel) is explicitly out of
  scope here.
