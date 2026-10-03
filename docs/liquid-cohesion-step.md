# Surface Energy Coupled To Liquid Motion

2026-10-03 opt-in Vulkan sequence diagnostic. Not enabled in ordinary browser
or native game scenes, not an implicit surface/pressure solver, and NOT accepted
as a realistic visible pour.

## Schedule And Rollback

Reuse the verbatim48B surface-energy WGSL described in liquid-surface-energy.md.
After aggregate frame clear, compute contribution/force/publication, then apply
the explicit kick velocity += acceleration*dt in a separate shared WGSL pass.
Motion/contact consumes kicked velocity, followed by existing density projection
and static contact correction. Frame reconstruction and rejection still refer
to ORIGINAL positions/velocities, not kicked input. This preserves whole-step
particle/vessel/time rollback after failures occurring later in the schedule.
Energy failure marks the aggregate sticky flag before frame commit. It does not
quietly replace failed physics with a successful zero-force step.

The kick uses its own16B uniform(dt,count,reserved0,0), five storage bindings:
original velocitiesRO, published accelerationRO, energy statusRW, kicked velocityRW,
aggregate statusRW. Separate dispatches provide storage dependencies; no extra
binding is added to existing eight-binding motion or density pipelines.
The bounded native helper owns scratch/uniforms/groups through GPU completion.
This is currently all-pairs up to512 particles. Production spatial hashing,
browser RHI scheduling and composed root-frame force integration remain open.

## Actual Evidence

- Seven strict Vulkan cases: sparse pair/asymmetric attraction, sigma-zero
  negative control, nonzero input velocities, exact paused state, force-budget
  failure, and successful kick followed by late density failure. Original
  particles/velocities and12-component vessel/time roll back bit-exactly.
  Independent CPU force oracle plus position rounding/frame velocity derivation
  gives max position error2.27374e-13m and velocity error5.82077e-11m/s.
- Codex independent review found that empty vessel snapshots could pass the
  fixture validator and that pause/late-failure witnesses were missing. Both
  gaps are fixed with regression tests and actual Vulkan cases.
- Existing50 strict combined cases and12 composed root cases still pass.
- Actual483-particle480-step pour: no rejection, clock4.0000002086s,
  minimum glass clearance5.97328e-8m, floor clearance0, max speed2.07027m/s,
  max inter-frame displacement.0172522m. This proves execution/contact bounds,
  not density convergence, conservation, capillary stability or fluid quality.
- Final growth reconstruction1,048,338 nodes,594 independent sampled values,
  header/capacity/tail checks pass. Max scalar.8532016873, only6 nodes aboveiso.5;
  scalar integral.0002476071681m3. Unlike the old all-below-iso spill, the new
  field is not provably empty, but only a tiny fraction forms a visible surface.
- Actual `.air-agents/glass-energy-view.png` inspected at256x192: aliased floor,
  tilted glass and essentially no visible spilled water. View-only GPU median
  12.806144ms excludes fluid/reconstruction/host; not scene FPS or acceptance.
- Full883 JS tests and production build pass. Cursor implemented only the
  bounded Rust helper; coordinator integrated/reviewed it and simplified scratch
  ownership/allocation. No live workers remain.

## Reproduce

```text
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-fluid-probe
node native/tools/liquid-cohesion-fixture.mjs .air-agents/liquid-cohesion.json
native/target/debug/liquid-fluid-probe.exe shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl shaders/compute/liquid-density.wgsl shaders/compute/liquid-frame.wgsl .air-agents/liquid-cohesion.json .air-agents/liquid-cohesion-results.json shaders/compute/liquid-surface-energy.wgsl
node native/tools/liquid-cohesion-fixture.mjs .air-agents/liquid-cohesion.json .air-agents/liquid-cohesion-results.json
node native/tools/glass-fluid-sequence.mjs create .air-agents/glass-energy-pour.json 480 --pour --surface-energy
native/target/debug/liquid-fluid-probe.exe shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl shaders/compute/liquid-density.wgsl shaders/compute/liquid-frame.wgsl .air-agents/glass-energy-pour.json .air-agents/glass-energy-pour-results.json shaders/compute/liquid-surface-energy.wgsl
node native/tools/glass-fluid-sequence.mjs validate .air-agents/glass-energy-pour.json .air-agents/glass-energy-pour-results.json
```

Next: mass-aware reconstruction of sparse droplets/thin sheets and independently
measured visible volume, capillary resolution/stability and viscosity/wetting.
Higher-resolution populations need hashed energy neighborhoods, not lifting an
all-pairs work cap. Do not increase sigma or lower iso as a cosmetic fix.
Ordinary browser/native entry points and full-frame performance remain required.
