# Earth Progressive Startup Candidate

Browser policy `shouldUseProgressiveCore` in `env/browser/app.js` enables the
existing preview pipeline for ordinary Earth (including planet alias), without
requiring framePerf/loopback flags. Rocket, Lab, Orbit and Lake defaults are
unchanged; legacy explicit local opt-in remains. `progressiveCore=0` opts out.
Precision QA always retains canonical startup. RHI/native defaults unchanged.

No WGSL/lighting/terrain/transmission algorithm changes. Full relief source
remains public default; point-pair/adaptive are NOT promoted. Primary Glass
remains eager. Preview is explicitly albedo-only, not final rendering; canonical
compilation starts after the first submitted frame, publishes at a real-frame
boundary and resets temporal history. Preview is excluded from exposure metering.

Public status shows lighting preparation (EN/RU), stays visible on errors and
hides only after canonical readiness. Profiled diagnostics retain detailed status.
The existing shader checklist remains independent for reflection preparation.

## Evidence And Open Release Gates

Policy matrix, real pipeline host first-frame/publication/cancellation, framegen,
status lifecycle/localization and actual init/teardown fixtures pass focused
checks. First full suite exposed stale isolated VM fixtures without the new
policy; fixed by executing the actual extracted function, not stubbing selection.
Final full suite:2758 tests/2733 pass/0 fail/25 skipped,58.544s. Skips include
unavailable optional local Naga hosts and opt-in GPU tests; this is not a new
GPU pipeline acceptance. Assembly check passes; WGSL bytes are unchanged.
Clean build/exact-artifact runtime receipts remain required before release.

Preflight old74ee artifact with explicit flag/full source: RHI returned15.778s,
v3 terrain committed16.974s, actual preview frames/then canonical status observed.
This is not exact new-artifact acceptance or faster final lighting/foreground FPS.
Canonical/reflection final image, movement/exposure and menu retirement remain
required on the new clean artifact. Only then promote and verify CI/public bytes.

Full engine/game/native/water/terrain/performance goal remains open. This patch
removes an avoidable blank-screen wait; it does not solve heavy final compilation.
