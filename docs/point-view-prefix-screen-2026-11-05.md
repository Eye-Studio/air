# Primary View Subset Prefix Feasibility

Successor: `primary-first-step-screen-2026-11-05.md` completes the missing value
screen. Actual GPU first endpoints already exceed these prefixes for ALL
1103200samples. This unchanged constant-prefix proposal is closed to runtime
integration/cost trials; do not follow the historical NEXT below again.

## Actual Screen

Independent read-only reviewer Schrodinger located existing source-bound and
view-qualification machinery rather than proposing another implementation.
`tools/survey-point-view-prefix.mjs` reuses six source modules from revision
79ac572ff1e1e49ec7e83eb4a7d50c671e8cc0cc. Normalized working sources must match
Git blobs before import; both frame75 inputs are SHA-pinned. No runtime changes.

Actual PRIMARY camera uniforms, not5052secondary rays:788x559=440492pixels;
all five AA phases;16-leaf/depth2 budget. The existing planner made13inspections
and returned10leaves. Two qualified bottom rectangles cover220640pixels;
eight other leaves refuse the method as not-inward-ray-bundle.

Both qualified subsets have stored-height range340.43524169921875..
342.029296875m. Camera348.3086242675781m is above their maximum but BELOW
whole-window maximum366.58941650390625m. Thus the previous whole-window no-op
does not apply to these view-qualified subsets.

Reserve canonical acceptance max(.05,end*1e-6) over the inspected interval.
Under the continuous radial model, norm >= projection onto cameraUp; using
the bundle's minimum radial projection rate gives strict prefix suprema
7.85646179595005m and7.01391643022487m. Supremum is NOT an inclusive endpoint.

## Limits And Next Gate

This is a feasibility census, NOT executable GPU safe distance or FPS evidence.
The reused eight-f64-ULP heuristic does not enclose GPU f32 frame/projection/
normalization arithmetic. Only inspected weight-one point-core segments are
enclosed; edge blends require a composed-field bound. No shader/GPU/default,
root handoff, HDR, motion, native, image or performance acceptance was obtained.

BEFORE a GPU prototype, compare these prefixes with ACTUAL canonical first
steps for this view. Existing local directional stepping and1.5overrelaxation
already skip empty space; positive prefix does not prove fewer queries.
Do not reconstruct the index or repeat the c2ee fixed4km/root trial. Additional
exclusion plus a complete f32/tolerance/first-root contract must precede GPU
handoff and whole-frame preparation-plus-render cost testing.

## Reproduction

```text
node --test tests/point-view-prefix-survey.test.mjs
node tools/survey-point-view-prefix.mjs <absolute-79ac-source-worktree> <absolute-pinned-frame75-directory> <new-absolute-output-json>
```

`evidence/point-view-prefix-screen-20261105.json` retains source/input hashes,
all leaves/refusals/intervals/prefixes. Eight focused tests pass. An initial
synthetic test had an inverted height interval; corrected the test, not the
validation. No new full suite/build/GPU timing/public release is claimed.
