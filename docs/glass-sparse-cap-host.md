# Glass sparse analytic-cap host (QA opt-in)

## Contract

Committed producers already publish a versioned sparse field, joint status
(32B / `array<u32>` length ≥8), mass-cap component buffer (8194×16B, header
model 2) and share the optical cap reader. The browser optical host may bind
that pair only when those identities are present together.

| Role | Owner / ABI |
| --- | --- |
| Sparse field + pose | `rhi/liquid-sparse-surface-gpu.mjs` → joint field |
| Joint status | joint publication status, 32B STORAGE |
| Cap components | joint `components`, `componentModel:'mass-cap'` |
| Optical consumer | `createGlassLiquidViewWGSL({analyticCaps:true})` + binding3 |

Floor/pose stay on the authored scene / published header path. Isolated
particles are tagged out of the coarse field and represented once as analytic
caps; density remains the default surface. Uncertain rays keep explicit reject
status. No mid-frame model switch and no fabricated puddle geometry.

## QA host wiring

`env/browser/glass-liquid.mjs` stays density by default.

- `?glassSurface=sparse` — existing sparse geometric opt-in (no caps).
- `?glassSurface=sparse&glassCaps=1` — fetches isolation/joint/tags/mass-cap/
  component-caps/cap-ray, enables
  `isolatedComponents` + `excludeIsolatedComponents` + `analyticCaps`,
  assembles compute `sources.caps`, builds the shared cap reader
  (`mass-cap` + `mass-cap-ray` + side helper + `component-cap-view-source`),
  and binds `runtime.renderData.status` + `components` into
  `rhi/glass-liquid-view.mjs` (status `minBindingSize` 32 when analytic).

`glassCaps=1` without `glassSurface=sparse` fails closed. Disposal, control
mapping and feedback ownership are unchanged.

## Checks

CPU: `tests/glass-host-startup.test.mjs`, `tests/glass-liquid-view.test.mjs`.
These prove option/fetch/bind contracts only.

## Open runtime gates

No claim of merged films, sustained puddle, image acceptance, FPS, native
parity or public activation. Assembly/Naga/CPU harness success is not GPU or
visual validation. Reproduce optics only with the existing sparse GPU harness
(`glass-sparse-runtime-gpu.html?caps=1&optics=1`) when a browser/GPU session is
available outside this assignment.
