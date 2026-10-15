# Orbital footprint angle grid

This extends the numerical evidence for `orbitalRibArcFootprint`; it does not
change rendering or constitute a new visual/FPS acceptance result.

`native/tools/orbital-footprint-grid-fixture.mjs` extracts the actual generated
WGSL function and its radius dependency. The independent f64 oracle intersects
two pairs of angularly perturbed rays with the physical tangent plane and
measures their planetary arc changes. It does not transcribe the production
projected-gradient expression.

The grid includes seven longitudinal positions (-20km through +20km), four
incidences (0.02, 0.1, 0.5, 0.95) and four normal azimuths. Inputs are rounded
to f32 before the f64 oracle. Central angular difference is 1e-6 radians.
Each GPU result reports actual/oracle footprint, checked against one with the
existing runner tolerance; no tolerance was changed. Normal/ray directions are
unit to f32 input precision. The exactly tangent sentinel is covered separately
by `orbital-rib-filter-fixture.mjs`.

Run from the selected source root:

```powershell
node native/tools/orbital-footprint-grid-fixture.mjs .air-agents/footprint-grid
native/target/debug/water-surface-status-probe.exe .air-agents/footprint-grid dx12
native/target/debug/water-surface-status-probe.exe .air-agents/footprint-grid vulkan
node native/tools/orbital-footprint-grid-fixture.mjs .air-agents/footprint-negative --no-projection-negative
native/target/debug/water-surface-status-probe.exe .air-agents/footprint-negative dx12
```

Fixture output is create-new only: choose unused prefixes for repeat runs.
The runner's historical water label does not mean this fixture tests water.
On 2026-10-16 both backends passed all 448 golden words (112 cases) on RTX
3060 Ti, driver 617.42. Removing the tangent-plane projection really failed
word 1: 0.020566959 versus 1. This negative is a failure, not a green test.

Cursor review `orbit-filter-review-20261016-f826be22` terminated at its fixed
120.709s limit with empty stdout, exit 1, no changes or final report. There was
no paid retry, and it provides no independent-review acceptance. Coordinator
inspection confirmed both monolithic compose and staged glass prepare call
the filtered glow. Secondary-path ray differentials, full rendered orbital
image, FPS/M4 and public deployment remain open. Browser safety was not bypassed.
