# Forest Shadow Selected Release

## Scope

Main-based selection starts at209d8393f (published runtimefa911a417). Sources
are the reviewed forest changes from8f73c61d8/afa481a80/99fa2e7bb/19136507e and
c9bafc2c4, with narrow manual host adapters for the older main renderer. No
existing ray-* shader, optics, indirect research, native implementation or
unrelated scene code is copied wholesale from the research branch.

Included:1088tall bare slightly curved trees,2500grass tufts, shared rendered/
Jolt microterrain, local interest/exterior-ground support, denser graded solar
fog, actual indexed mesh Sun shadows and late-only canonical planetary
atmospheric camera-leg transport. Ground and foliage use the same map; fog
solar midpoints query it, ambient is untouched. Compare Sun-off/on order is
independent. Other scenes do not prepare these forest-only passes.

Canonical sources remain shared modules. Native host activation of these
features is NOT included by this browser release. See original method docs:
forest-ground-2026-11-09.md, forest-dry-solar-2026-11-09.md,
static-sun-shadow-integration-2026-11-09.md and late-raster-atmosphere-2026-11-09.md.

## Verification

Actual SELECTED-checkout D3D12 receipts in
`docs/evidence/forest-shadow-selected-20261109/`, authenticated by tests:

-16384ground-only receivers lit;2936blocked/10477lit with real tree geometry;
  66CPU triangle witnesses with0hard mismatches. Map-only warm median.65536ms,
  NOT renderer FPS. Actual rigid and separate fog-only controls pass/errors0.
-Odd right-eye61x7 atmosphere view changes217late pixels and leaves807ordinary/
  other-eye/workgroup-border pixels poison. Disabled atmosphere is identity,
  alpha preserved, errors0. Canonical integration, no whole-image double fog.
-Full Node3336tests:3296pass/40opt-in skips/0fail,101.4s, concurrency4.
-Source pass assembly check passes. Runtime tests include actual Jolt forest
  ground contacts and continuous entry/exit across authored terrain coverage.
-Independent selected-host review found no new actionable defects after fixes.

These checks do NOT prove ordinary browser image/console/whole-frame FPS,
photorealistic trees, native parity, analytic surface sky irradiance, cloud
camera transport, multiple scattering or fog-extinguished lens ghosts. Those
remain required goal gates, not silently completed by this release.

## Delivery

Clean exact-commit production build and deployment verification are pending.
Do not call the old public runtime a delivery of this new forest selection.
