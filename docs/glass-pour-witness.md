# Real Glass Pour Witness

## Reproduction

Serve repository root and open `/tests/glass-pour-gpu.html` in a WebGPU browser.
The diagnostic executes the actual shared runtime/shaders: 483 particles,
25ms frames, three substeps, four density iterations. Lift the vessel 9cm,
rotate 90 degrees over two seconds, then hold. Full particle/field readbacks
are diagnostic only, not part of normal rendering. The page reports normalized
shader hashes, checkpoints and rejected feedback. Unit interpolation/trajectory
checks: `node --test tests/glass-pour-diagnostic.test.mjs`.

## Floor wall drag QA candidate (2026-12-03)

Dense-spill investigation: `liquidWorldProjectFinalVelocity` removes inward
normal velocity on the floor but leaves tangential motion, so near-isolated
particles can glide across the floor without cohesion.

Dense browser Glass admits `12`/s floor tangential drag by default (WGSL anchor still
`0`; host patches once). `glassFloorWallDrag=0` is diagnostic opt-out; sparse
(`glassSurface=sparse`) keeps shader `0` unless `glassFloorWallDrag=1`.

- After each substep's `liquidWorldProjectFinalVelocity` in `reconstructVelocity`,
  `liquidFrameApplyAdmissibleFloorWallDrag` applies finite `rate * dt` damping to
  velocity tangent to the floor normal only when floor contact is admissible
  (`abs(floorClearance) <= tolerance * 8`). Paused frames (`dt == 0`), disabled
  floor packets, airborne particles and rate `0` are unchanged.
- Damping is limited along the segment from the already-valid projected velocity
  to the fully floor-damped proposal: every active wall/bottom non-inward check must
  pass at the chosen scale, or the helper keeps the projected velocity (never adds
  tangential energy on a stationary floor, never accepts inward motion). Canonical
  `glassFail` remains for invalid floor packets, missing features, or clearance fail.
- Browser admission: production dense Glass (`env/browser/glass-liquid.mjs`, no sparse
  query) and the dense-pour diagnostic share `resolveFloorWallDragAdmission` /
  `applyFloorWallDragFrameSource` in `engine/water/liquid-floor-wall-drag.mjs`;
  `createGlassLiquidRuntime` patches `liquid-frame.wgsl` once at authored `12` /s.
  Canonical `liquid-glass-contact.wgsl` is untouched.

Floor wall drag is a **boundary dissipation model**, not proof of cohesion,
wetting, conserved visible volume, or physical puddle formation.

### Matched dense A/B (240 frames, explicit query controls)

Witness A/B must set `glassFloorWallDrag` explicitly so coordinator comparisons stay
matched; ordinary production dense URLs omit the query and still admit drag.

Control A (diagnostic drag off): `…/glass-pour-gpu.html?glassFloorWallDrag=0`

Candidate B (diagnostic drag on): `…/glass-pour-gpu.html?glassFloorWallDrag=1`

Compare checkpoint `onFloor`, `centersUnderIso`, `occupiedNodes`, and frame shader hash
for `frame` at frames 0/29/109/159/239. Coordinator acceptance requires WebGPU browser
run; worker supplies CPU/source negative controls only.

**RTX 3060 Ti scope (ordinary keyboard, dense pour witness):** control A reported
`surface` feedback flag `1` at simulation `t≈5.26`s; candidate B remained runnable
through `t≈6.46`s on the same trajectory. This scopes timed surface publication during
the pour, not watertight puddle proof, conserved visible volume, native parity, or
measured foreground FPS.

Tolerance: expect lower mean horizontal speed on floor-contact particles when B is enabled
vs A; iso-capacity grow rejection may still occur (~frame 197–205). Drag does not change
pitch, iso, capacity, solver mass, or optics.

### Segment-limited drag gate (post-fafa5c3b9, 2026-12-03)

Worker CPU negative control: moving wall at `(-0.3,0,0)` with normal `(-1,0,0)` and
projected tangent `(-0.3005,0,0.5)` at `dt=25ms/3`, rate `12/s` — legacy full damp
returns `glassFail` equivalent; segment helper accepts with `0 < dragT < 1`, tangential
between full damp and identity, floor normal unchanged. Competing active wall+bottom
and inactive wall cases are in `tests/glass-pour-diagnostic.test.mjs`. Measured dense
pour A/B GPU checkpoints remain coordinator-owned (control A vs B URLs unchanged);
worker did not launch WebGPU.

## Actual Browser Evidence (2026-10-04)

RTX3060Ti browser WebGPU, repeat run saved in
`.air-agents/glass-real-pour-domain-20261004.json`.
At simulation t4s: 440/483 particles touch floor; 466 particle centers are below
the published isosurface threshold; only21 of329574 nodes exceed that threshold.
This is evidence of invisible sparse spill, NOT conserved visible volume.

Frame200 rejects surface with flags1 while physics root remains0. Committed
particle support bounds span x2.5544m, y0.09443m, z2.02746m. Even an unsnapped
8mm lattice requires approximately321x13x255=1064115 nodes, exceeding the
1048576 allocation. These CPU dimensions are diagnostic approximations, not
the shader's directed f32 planner; the excess is much larger than endpoint
rounding. Repeated runs fail around frame197..205 with the same shader hashes;
atomic accumulation changes the precise particle trajectory.

The shader's `surface_try_grow_plan` rejects oversized products before header
publication; the previous coherent view is retained. The failure is not evidence
of missing renderer alpha or an absent floor contact. GPU console errors were
empty. The diagnostic reports rejection rather than silently clipping mass.

## Next Physical Work

The compression-only PBF density projection does not supply fluid cohesion or
physical surface tension. Isolated poly6 contributions can lie below iso0.5,
so keeping particle count is insufficient to preserve rendered liquid volume.
Physical cohesion/boundary wetting and mass-aware local surface reconstruction
remain required. Surface-energy numerical prototypes are not enabled gameplay.
Increasing a dense allocation, lowering iso, coarsening pitch or drawing dots
does not meet the requested persistent physical puddle requirement.
Use this failing trajectory as a regression when integrating the actual solution.

Independent Cursor review glass-pour-root-cause-20261004-b845f7ec completed
70.039s with no edits/violations. It confirms the grow rejection and compression
clamp paths by static inspection, not GPU acceptance. Enabling artificial
pressure alone does not supply physical surface tension or visible mass proof.