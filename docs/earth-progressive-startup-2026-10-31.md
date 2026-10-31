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

## Exact Artifact Acceptance And Promotion

Clean build3745cf2d91d2005350c18a59e2f0e9dfc2909c4c completed123.8s,
dirty=false, app.e23944c453.js/character.4dc746b027.js/styles.be87a848e6.css.
Same existing Chrome tab, ordinary `?scene=earth`, NO framePerf, no progressive
flag, no geographic override. Actual RHI receives progressiveCore=true,
lazyPrimaryTransmission=false, relief source full. RHI returned15980.4ms;
v3 fine/point committed16417.8ms. Observed real preview, core-ready121987.2ms,
requested base reflections-ready496982.4ms. Other optional families idle.
Full preparation still UNACCEPTABLY long, not a cold-cache benchmark or FPS gain.

Image inspected after publication: ordinary initial Sun28 produced a night view;
real UI Sun-altitude85 edit restored visible house, ground, spheres, shadows,
opaque astronaut and reflective visor, with exposure adapting. Original Sun28
restored via UI. No additional source cohort or shader request was needed.
Compiler/error/state/preview/daylight captures are under
`docs/evidence/earth-progressive-3745-2026-10-31/`. No console errors,935 real
frames/0 generated. Menu dispose828494.1 -> disposed828535.3ms (41.2ms),
current owner/source/core cleared. This is not all-platform image quality,
foreground throughput or continuous camera-motion acceptance.

Independent Codex read-only review found no actionable change bug. Exact tested
revision non-force promoted to main; deployment/public bytes still require their
own receipt. Do not claim site updated from a successful push alone.

## Public Delivery

Deploy41225969061 SUCCESS, build-push124610067598 completed17:48:09UTC,
deploy124610976152 completed2026-10-31T17:48:52UTC on fsaint-vps-2. World-data
check intentionally skipped for unchanged data, not a new geographic-data gate.
Independent `node tools/verify-web-release.mjs https://airengine.tech/
3745cf2d91d2005350c18a59e2f0e9dfc2909c4c` passed trusted HTTPS revision,
landing/game HTML references, bundle content hashes and all four declared UI
assets. Public build17:47:25.720UTC; app.300d28164f.js1794209B,
character.4dc746b027.js1001098B/styles.be87a848e6.css10239B. Server app bundle
differs from local obfuscation output; source revision is identical, not an
assertion of cross-build app byte identity. Public menu visually inspected in
the existing tab, console errors[]. No new public GPU scene/FPS benchmark run.

Workflow: https://github.com/Eye-Studio/air/actions/runs/41225969061
No workflow rerun or extra Telegram diagnostic messages sent.
