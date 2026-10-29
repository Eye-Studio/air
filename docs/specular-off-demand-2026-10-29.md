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

## Clean Candidate

Main-based selective030eb7962c1dcd4cde1324c9a4cc7044b6265f85 (parent9c746472),
five runtime paths/eleven reviewed paths total, no shader or experimental host
promotion. Source1987nonasset blobs verified against Git/EOL normalization;
alternate index preserves normal HEAD/index. Clean2300PASS/21skip/2321total,
49.734s; build93.2s PASS/app.89c56243d5/dirty=false; offline native check9.60s
PASS/52existing warnings. No native execution/parity claim.

Existing4173 was confirmed not listening; restored ONE hidden HTTPS server,
0.0.0.0:4173 (pwsh29404/node12088), no additional visible terminal. It serves
the clean030 artifact. Old9c dist retained at
`.air-agents/dist-before-specular-off-030eb796`. Snapshot dist moved to root.

Actual ordinary LOCAL Lab with initial OFF: all required stages ready, no
Specular compile entries or GPU pass rows, image/errors[]; actual UI ON compiles
all five Specular stages and reflections appear; OFF restored original setting,
and Specular samples cease/age out while the scene continues; normal menu exit.
Raw local-off/on/off-again captures and compile/error logs in
`evidence/specular-off-2026-10-29/`. The ~1Hz automated RAF/mixed rolling GPU
window is NOT a foreground benchmark or before/after performance comparison.

Ordinary LOCAL Orbit with initial OFF reached every required Glass stage through
GlassCompose; actual night-side astronaut/ribs/glass image and errors[], normal
menu return/errors[] pass. No Orbit Specular compile/pass occurs. This confirms
the retained Glass color-owner binding, NOT final orbit lighting/geometry quality
or FPS. Required glass remains slow: Prepare71.172s/SolarLighting103.802s/
Compose31.368s in this cache-uncontrolled run. No claim that OFF eliminates
necessary glass compilation. Filtered Orbit logs start13:12:30Z to exclude the
earlier Lab ON test from the same tab's retained console history.

Clean candidate030 local acceptance is complete for this scoped demand change.

## Public Delivery

Main030eb796 deployed successfully in Actions40881186418. Independent HTTPS
verification accepted the exact revision, HTML, bundles and declared UI assets;
public application bundle is app.ac5fda737d.js. Raw result:
`evidence/specular-off-2026-10-29/public-delivery.json`.

Ordinary public Lab reached full required readiness through Atmosphere with
reflections ON (the existing public-origin setting, not changed by this test).
The room, astronaut and sphere reflections were visually inspected; captured
error log is empty. All five Specular stages really compiled. Records:
`public-lab.txt`, `public-lab.jpg`, `public-lab-compile.json`,
`public-lab-errors.json` in the same evidence directory. Compilation was
cache-uncontrolled; these times do not prove cold NVIDIA startup performance.

The browser connection disappeared after opening settings, before any setting
was changed. Native window automation then stopped because it could not verify
the current URL. Public menu-return and public OFF->ON checks are NOT accepted
from this interrupted run. Local OFF->ON->OFF and menu acceptance above remain
separate evidence. The public tab was left at the Lab settings view, not claimed
to be a clean menu. No replacement browser or renderer was launched.

Automated RAF remained around1Hz; no foreground FPS or speedup is claimed.
Earth frame cost and mandatory world/glass NVIDIA compilation remain open demo
blockers. This shipment does not justify marking the full goal complete.
