# Explicit Reflection-OFF Demand

## Contract

`engine/render/reflection-demand.js::needsSpecular` follows the packed f32
reflection flag. Only explicitly disabled ordinary reflections, dry topology,
and no glossy/GI force or indirect consumer admit the bypass. Unknown/NaN flag,
water and GI remain conservative. This does not disable a requested effect or
change defaults, samples, material equations, resolution or shader sources.

Browser `app.js` forwards initial demand. `rhi/webgpu.js` updates it from actual
frames and optional consumers. `webgpu-pro-pipelines.js` excludes Specular from
required readiness and compilation only for that typed bypass. Primary Glass
remains required. An ON request during pending OFF compilation waits and then
ensures its captured profile before optional consumers; close/failure guards
remain active. Existing in-driver compilation is not cancelled by this change.

With optional consumers absent, the final atmosphere pass reads Glass's
`fxScratch` when primary transmission exists, otherwise `litColor`. The old
disabled Specular chain only forwarded these RGB values; atmosphere reads full
primary `hit.t`, not the forwarded legacy alpha. This removes the five Specular
stages and intermediate copies, not glass optics. Cloud compositor selection
still passes through the existing readiness mapper. Enabling reflections later
compiles missing stages through the same serial queue and retains successes.

## Verification Status

Independent source reviewer Poincare found two defects: bypass cloud selection
and ON-during-pending-OFF readiness. Both fixed and covered by extracted actual
planner/lifecycle tests; source re-review found no remaining issues in those
fixes. No worker GPU/build or native-parity claim.

47 focused host/policy tests PASS. Full worktree suite2408 PASS/34 skipped/
2442 total,0failures49.002s. Tests cover dry opaque/transmission, wet/GI refusal,
f32 thresholds/NaN, serial demand transition, close during pending transition,
cloud compositor/input binding, and default full chain retention. Clean release,
actual ordinary browser image/OFF->ON->OFF and GPU timing are not yet accepted.

Shared WGSL is unchanged. This is browser frame-graph demand work; native host
admission parity remains an explicit full-goal gate, not silently claimed here.
It does not solve performance or first compilation with reflections enabled.
