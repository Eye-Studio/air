# Actual game clock limits exact history usefulness

## Finding

The normal-clock GPU fixtures advanced frame.time and sample tick but kept Sun
direction fixed. Ordinary app computes skyRotation from simulationDate and
subtracts it from sunAzimuth every real update. timeScale defaults to1. Sun
direction is written to F32 uniform words40/41/42, all retained by the actual
owner-derived primary/atmosphere projection. Exact history must invalidate when
these bits change; dropping them would be incorrect.

CPU audit executes the actual extracted app Sun block, Date advancement and
engine/hud.js skyRotationFromDate, then feeds its F32 Sun subset to the actual
solar lifecycle. At2026-11-14T12:00Z,35degree elevation/120degree azimuth,
120updates at1/60second and timeScale1 produce120distinct keys,120resets and
zero reuses, even with every other input held ideal/fixed. Paused control gives
one reset and108reuses. This is a sampled CPU source result, not a live browser
trace or a theorem for all dates/frame rates/settings. Local precision QA also
freezes dt, so its stationary savings cannot prove ordinary-world usefulness.

## Implementation

Shared solar-history-session accepts optional sunDirection. The browser presenter
supplies the current raw direction; it is compared at exactly the existing F32
key precision. Twelve stable real observations are required before preparation.
Movement immediately removes active history and returns to canonical. No Sun
rounding/bucketing, clock freeze, dependency removal or shader-key relaxation is
introduced. Generated frames do not count observations. sunStableFrames appears
in diagnostic session status. Omitted direction preserves legacy explicit callers.

The admission gate predicts no future stability and does not replace the full
RHI key; it merely avoids compiling a pass for a currently moving keyed source.
In the actual source-audit sequence, timeScale1 launches0preparations, paused
control launches1.30focused source/session/presenter/submission tests pass.
Independent review found no concrete scoped issue and confirms sampled limits.

## Consequence For The Main Goal

Do NOT treat previous15-21% stationary/direction-fixed GPU savings as an ordinary
game FPS fix or continue equivalent stationary-history qualification runs. The
feature remains a restricted exact stationary-world experiment, defaultOFF.
No new GPU/browser acceptance or production deployment occurred.

Return performance work to moving-world transport cost and startup. Existing
sunless elimination already exists in shaders/webgpu/sunless-atmosphere.mjs;
do not repeat it. A different existing boundary is the single selected query in
shaders/webgpu/atmosphere-solar-estimator.mjs, but its moving-frame noise/HDR
quality needs evidence and previous rejection review; it is NOT qualified.
Do not replace this finding with unbounded approximation or weaken image gates.

Sources/tests: tools/helpers/solar-game-clock-audit.mjs,
tests/solar-game-clock-audit.test.mjs, engine/render/solar-history-session.mjs,
env/browser/presenter.js, tests/solar-history-presenter-session.test.mjs.
