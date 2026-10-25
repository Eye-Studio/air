# Direct Lighting Uses The Shared Split

Superseded production order and recovered runtime evidence:
`docs/direct-solar-visibility-2026-10-25.md`. Direct now has five stages; the
four-stage description below records the earlier checkpoint, not current order.

## Implementation

`ray-lighting-stage-builder.js` now accepts Direct as well as Glass/Specular.
It retains Direct's full1.0/1.0 main/player shadow policy and original per-pixel
leaf loop. `ray-pass-manifest.js` schedules prepare -> local lighting -> solar
lighting -> compose, with no expand pass and dispatch depth1 throughout.
Readiness still awaits the entire Direct family before the first frame.

No new formulas, samples, buffers or record layout:816B scratch and primary
sky/ring guards are unchanged. Local stores interim leaf.color, solar applies
the remaining canonical math and opaque-terminal Beer once. Prepared primary
sky/ring color remains owned by prepare/compose, not either lighting phase.
Raw continuation generation and native monolithic sources are unchanged.

Numerical fixture tooling now distinguishes dispatch depth from leaf slots:
Direct dispatches one Z lane but owns up to4 leaves per pixel. Glass/Specular
retain12/4 disjoint lane slots. This avoids incorrectly dispatching Direct's
existing loop four times in a test.

## Evidence And Limits

Full sequential suite before the newly integrated worker file:1228tests,
1227PASS/0FAIL/1SKIP. The four new direct-split-lighting tests separately PASS.
Explicit Naga validates Direct water/world capability variants plus numerical
fixture shaders. Assembly11passes and web build app.917bbbed96.js PASS.
No native application/runtime acceptance was performed in this step.

Actual same-tab Chrome GPU numerical comparison: Direct12cases/30color words
MAX ERROR0 versus original unsplit shader; missing-solar control rejected.
Glass48/Specular12 regression cases also exact0 (348color words). Other record
bits retained. These use real shade/leaf/entry functions with deterministic
external visibility inputs, NOT full physical shadow geometry or game FPS.

Ordinary Rocket startup was requested at trusted HTTPS4202 with the new bundle.
Its final image, console and compile/first-frame time were NOT accepted in this
turn: Windows Computer Use stopped at URL-confidence enforcement while trying
to activate the one returned Chrome window for a foreground FPS measurement.
No bypass, retry through another UI route, browser restart or security change.
Do not infer production timing from earlier Glass/Specular measurements. Resume
same-tab inspection when permitted; an observation failure alone is not a crash.

Cursor direct-split-tests-20261025-v1-387bc8d7 terminal timed_out120.699s/exit1,
one allowed test file/no violations. Coordinator reviewed/integrated after fixing
two VM cross-realm array assertions;4tests PASS. No paid retry/live worker.
The broader platform/mission/water/world/performance goal stays active.
