# Native orbital promotion

## Scope

Primary native compilation reads primary `shaders/webgpu/`, not the browser
release worktree. Its radius was already125m, but its rib trig, distant filter,
inside-camera classifier and wall solver were older than candidate c6bf3992.

Promoted only eleven orbital WGSL functions into primary
`shaders/webgpu/ray-intersections.js`, preserving the surrounding native/water
WIP. The three camera-medium calls in `ray-shading.js` now use
`cameraInsideOrbitalTube()` with rebased orbitalFrame.zw. Primary's existing
125m radius literal is unchanged; the selected generator's authored-JS radius
dependency was NOT silently ported without its assembly/test loaders.

All eleven promoted function bodies match the selected candidate exactly after
whitespace normalization. Implementations/invariants are documented in
`orbital-rib-motion-2026-10-15.md`, `orbital-distant-rib-filter.md`,
`orbital-footprint-grid-2026-10-16.md`, and `orbital-wall-precision-2026-10-16.md`.
Source blobs after promotion: intersections6d165f93666bbae7cd1152bda472bdb4284181df,
shadinga560177e4d145c9cdd63a0660d6b4f8999b2981d. Native physics blobs remain
jolt70ed181b768a253c35cad0999332f191e2f27a54,
mod7564f666e9379451e5a5ffe0412041f17dedb54e.

## Actual Evidence

Before promotion, the COMPLETE existing `native/tools/run-jolt-probe.ps1`
finished successfully on primary. This includes actual lab/gameplay, radial
Earth, translated Earth restitution and orbital shell solver probes, all
reporting ALL ASSERTIONS PASSED. Default gl-native unit suite:168passed,
5ignored; explicit no-default-features:152passed,5ignored. Ignored cases were
not acceptance. The latter is diagnostic legacy mode, not Jolt parity.
Log `.air-agents/native-jolt-full-20261016.log`.

The real welded native-Jolt travel case covers both ordinary and1.5e11m
translated centres:2400/2400 support samples, travel372.51320/372.51331m,
maxgaps2.89750/2.87841mm, unchanged5mm budget, actual rebasing/patch rebuilds,
and no fake planetary floor at orbit.

After promotion, pass assembly and scoped runner `-SkipRun` passed both native
feature checks/Naga compilation plus9actual adapter tests. The16targeted JS
tests passed. These include primary's existing legacy Jolt-WASM shell tests;
they do not mean primary's browser host has been migrated to the selected
shared-WASM lifecycle implementation.

After shader promotion, reran all default-feature gl-native tests with
`run-jolt-probe.ps1 -NativeTestFilter '::'`:168passed,5ignored,0failed in24.46s,
zero filtered. Log `.air-agents/native-orbit-promoted-full-tests-20261016.log`.

Copied the four orbital numeric fixture generators and filter test to primary.
Actual fixtures extracted from PRIMARY source passed DX12 and Vulkan on
3060Ti/617.42:128motion/512words,96filter/384words,112footprint/448words,
198wall/792words. Each backend checked2136golden words. The generic runner
used was the existing selected `native/target/debug/water-surface-status-probe`;
its water labels do not change what these shaders test. No browser automation.

## Limits

The actual default-Jolt Windows debug application was rebuilt after promotion
with `run-jolt-probe.ps1 -BuildAppDebugOnly` (success,20.08s). Executable SHA256:
A2194C24791E9CA81ED06E9DE41EAC4E44CE357E570E0BD92DBA31ACF82A2F01.
It was not launched or visually accepted by this check.

Primary native/renderer files still contain pre-existing WIP and are NOT in the
scoped browser branch; do not bulk-stage them or call this a shipped Windows
release. Full runner/probe replay preceded shader promotion; the complete
default native unit suite was rerun after it. No native scene-image/FPS or Mac M4
acceptance was obtained. Browser active-URL safety remains unresolved; it was
not bypassed. Trusted public build metadata still reports25ab7c99, built
2026-10-15T14:52:57.868Z, not the local orbital candidate. No deployment here.
