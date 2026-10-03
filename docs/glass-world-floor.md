# Glass Liquid World Floor

Experimental shared GPU contact, 2026-10-03. The demonstrated through-floor
spill is fixed; pouring quality, render-domain growth and FPS remain unaccepted.

## Contract And Algorithm

The128-byte uniform retains size/bindings. Float11 is solver-local floor height;
float15/23 are matching exact0/1 flags. Disabled height must be zero. Enabled
floors must be finite, within4096m and resolve radius in f32. Host/RHI/WGSL
validate equivalent metadata, including paused/empty submissions. Static density
packets preserve it. Packing subtracts the f64 Y origin before casting floorY;
game data is already local, never add millimeters to1e12. Motion position.w is
collider metadata, not the48-byte vessel state's opaque position word.

The horizontal/static plane shares remaining-time CCD with glass. Earliest floor
TOI truncates the glass sweep; an earlier glass hit changes velocity and resweeps.
Initial floor overlap is checked BEFORE any glass nudge. Density corrections use
the same path at static current pose. One32-iteration final manifold enforces
wall/bottom/floor; glass-only API wraps it without changing prior solver routes.

Valid plane support stays intact; actual below-support correction rounds support
outward by one f32 value. A4*tolerance plane skin incorrectly rejected a valid
particle under an inverted glass bottom. Conflicting contacts fail/roll back
rather than publishing penetration. Existing work/tolerance limits are unchanged.
The game floor defaults to-0.01m; experimental view receives that same f32 height
and renders an unbounded plane. View/host optical WIP remains pending acceptance.

## Actual Evidence

RTX3060Ti/NVIDIA617.14 Vulkan executes production shaders:
-14 motion fixtures include fast/oblique CCD, full tangent displacement, support,
 disabled controls, overlap/metadata rollback, narrow inverted support and both
 glass-first/floor-first orderings. Independent glass validation:3.9992um minimum,
 zero inward speed.
-Three empty roots test enabled floor, bad first metadata and bad paused last
 metadata. Early private vessel/time survives in diagnostic history; failed root
 publication restores the original state atomically.
-Unchanged50 combined/12 root fixtures and five small-angle regressions pass.
-483particles/480step pour: no rejection; exact predecessor/pose/compensated clock
 validated, floor clearance0, glass clearance4.1441nm, maxspeed2.05893m/s,
 clock4.000000208616257s. Retained particles are not volume/convergence proof.

Cursor authored the candidate; Codex Bernoulli found overlap masking, invalid
floor skin and weaker GPU validation. Coordinator fixed these and added Vulkan
witnesses. The independent plane oracle's early break also lost remaining tangent
motion; the oblique case now tests the complete interval.

## Remaining Gates

Extreme velocity can produce TOI too small to advance global f32 fraction:
branch arithmetic t0=.5, dt1/120, clearance20um, speed1e5m/s. This rejects/rolls
back, never skips a certified event. Full sequence reachability is unproved;
compensated temporal handling remains open. Do not advance a whole ULP or widen
tolerance. Exact opposing support can also make glass's own4*tolerance nudge
conflict with the floor and reject feasible contact; joint position correction
remains open (plane skin is fixed, glass skin is not a general manifold solver).
Moving mixed manifolds, CPU floor parity, general terrain, viscosity/
cohesion and two-way rigid-body coupling remain unaccepted.

Spilled liquid spreads around2m, exceeding the fixed31^3 surface grid's24cm span.
Multi-grid/growth is the next delivery gate: do not coarsen/delete particles or
call a frozen field accepted pouring. Browser TLS/controls/images, ordinary
native glass scene and simulation+surface+view timings/FPS remain required.

```text
node native/tools/glass-floor-fixture.mjs floor.json
native/target/debug/liquid-motion-probe.exe shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl floor.json floor-results.json
node native/tools/validate-liquid-motion-results.mjs floor.json floor-results.json
node native/tools/glass-floor-fixture.mjs floor-root.json --root
node native/tools/glass-fluid-sequence.mjs create pour.json 480 --pour
node native/tools/glass-fluid-sequence.mjs validate pour.json pour-results.json
```

Use combined-probe arguments in docs/glass-control-frame.md for pouring; append
floor-root.json/result path after its strict input for root witnesses.
