---
name: air-physics
description: "Implement or validate Air Jolt WASM/native physics, restitution contacts, large-world rebasing, solver lifecycle and orbital-shell collision. Use for actual solver parity, not renderer shadows."
---

# Air Physics

Paths are repository-relative. See `skills/feature-map.md` for related systems.
Browser adapter: `engine/physics/jolt-body.js`; native:
`native/src/physics/{mod.rs,gameplay.rs,jolt.rs,jolt-settings.cpp,jolt-settings.h}`.
Scene roles originate in browser factories and `native/tools/export-scenes.mjs`.
Read `docs/native-jolt-integration.md` and `docs/restitution-contact-gates.md`
for setup and evidence; recheck source before treating dated results as current.

## Solver Ownership

- Selected Jolt is not execution. Require a ready world, successful finite
  positive-dt steps and observable failures. Native diagnostics use
  `successful_jolt_steps`; unavailable/feature-off must not fake completion.
- CPU positions are f64/JS doubles. Subtract the anchor before f32 Jolt input.
  Rebase must preserve velocity, identity and contact behavior.
- Native pins joltc-sys 0.3.1/Jolt 5.0.0; browser uses jolt-physics WASM. The
  typed C++ bridge needs matching headers/flags, not guessed struct offsets.
  Detach the owned listener before freeing it or the physics system. Partial
  initialization must release every resource exactly once.
- As of 2026-10-02 native owns orbital shell contacts; browser production ring
  still reports `post-step-js`/`not-in-jolt`. Isolated candidates are not parity.
- Browser facade now selects ring collision ownership from the current step's
  `shellOwned` result. Manual correction must not run when Jolt owns it. Do not
  monkey-patch `EngineRing.collideSphereWithRing` globally or put persistent
  ownership flags on scene objects: backend transitions must remain explicit.
  `tests/ring-physics-ownership.test.mjs` covers dispatch/error propagation;
  it does not prove that a real shell has been integrated.

## Restitution Contract

UserData roles agree in JS/Rust/C++: player=1, dynamic=2, ground=3,
static-wall=4, ring=5. Author roles, never infer floor from dimensions or names.
Lab ceiling is static-wall; planet tangent is ground. CPU exported roles are
parallel to boxes, leaving the GPU box ABI unchanged.

Apply live multipliers in Added AND Persisted, without rewriting authored
body restitution, rebuilding worlds or resetting velocities:

- Player involved: zero.
- Dynamic/dynamic: `object * 0.5 * (a + b)`, not maximum.
- Supporting Ground/Ring: `dynamicRestitution * object * floor`.
- Other static or unsupported Ground/Ring: `object * a * b`.

Jolt normal moves body2 out. Negate when dynamic is body1 before testing
`normal dot localUp > 0.35`. Ground AND Ring need this gate; ceilings and
undersides must not become floors. Up is lab +Y or planet radial. Audit whether
player-derived up is sufficient for distant bodies before claiming world-wide
accuracy. Browser callback errors are retained and thrown after Step, not
through WASM.

## Verification

`node --test tests/jolt-restitution.test.mjs` executes actual WASM.
`native/tools/run-jolt-probe.ps1` checks feature-on/off and runs real
physics/gameplay/Earth/orbit probes. Use an idle `-CargoTargetDir` to avoid
replacing the live release; inspect source paths when reusing worktree caches.
Change settings during an existing contact: prove Persisted coefficient AND
physical response, unchanged rebuild count, and authored restitution.
Last-contact snapshots are last-writer-wins; isolate pairs from unrelated
contacts. Never accept `coefficient matches OR any contact exists`.
Verify initial inside/outside before penetration checks. Production tube
diameter is 250 m; synthetic 50 m probes do not prove production acceptance.
The production native probe now checks 250 m floor rest and ceiling/side hits
at 30 m/s. Segment counts derive from the 2 mm sagitta budget without a 512 cap
(125 m radius requires 556). Use `2*asin(sqrt(error/(2*radius)))` to avoid
`acos(1-error/radius)` cancellation. Do not relax tessellation precision after
changing dimensions.
Default Jolt CCD threshold .75 can miss a substep that moves a small sphere
deep into a thin wall. Current native typed settings/readback use threshold .05
and max penetration .001, both fractions of inner radius, NOT meters. Verify
large sphere radii separately: a fractional CCD tolerance is not a universal
millimeter budget. Record collider construction separately from steady step cost.
Cover floor/underside/wall/ceiling, body ordering, high speed, seams, translated
worlds, variable dt, cleanup and feature-off identity.

Capillary feedback consumer: `engine/physics/liquid-rigid-feedback.mjs`, `docs/liquid-jolt-feedback.md`. Require explicit between-step phase and dynamic body, matching owner/body/solver-frame epochs before pointer use. Correct fixed-origin moment at actual COM, reject overflow and poison partial mutation. Isolated GPU-to-Jolt evidence is not ordinary vessel scene wiring.

For dynamic hollow glass and bottom-origin grab controls read `docs/glass-vessel-jolt.md`: density-bearing compound bottom/annular convex sectors, actual COM, native-pointer/f32/phase guards and retryable detached cleanup.44GPU cases include10 compound applications and real-Jolt grab/release witness. Faceted shape differs from analytic SDF; ordinary scene pressure/CCD/interleaving/pour/puddle/native/FPS remain open.

For ordinary Glass experimental Jolt trajectory read `docs/glass-rigid-frame.md`: dedicated micro-scale world, actual speculative StateRecorder steps, private packet integrity and GPU clock/pose before commit. Menu toggle and mouse control verified past80simulationseconds at256x144/52-54completed renders/s. One-way body motion only; pressure/CCD/interleaving/pour/puddle/volume/native/FPS remain open.

For shared glass per-event opposite delta-v/fixed-origin moments and post-CCD terminal-velocity reconstruction read `docs/glass-contact-reaction.md`. Private prediction snapshots precede density; constrained displacement/dt is added once. Radial shortcut precision uses participating x/z, descending bottom candidates also y, never unused vessel height; unsafe shortcuts fall back to bounded SDF with unchanged tolerance/budgets. Actual14contact/44transaction GPU cases and1581JS tests pass. Reaction fields are NOT yet published to Jolt; pressure attribution/interleaving/pour/puddle/visible volume/native runtime/finalFPS remain open.

Production contact J/K export: `docs/liquid-contact-reaction-export.md`. Shared WGSL specialization and opt-in root transaction export mass-scaled initialCCD/terminal-projection impulses and fixed-origin moments,32B per particle. Working clear once/frame, additive substeps, rejected root zeros all active records. Actual12GPU cases,44legacy transaction cases and1587JS tests/build/assembly pass. Latest-only/count-governed output is not an immutable Jolt snapshot. Pressure/reduction/immutable capture/Jolt interleaving/ordinary scene/pour/puddle/native/FPS remain open.

Production contact reduction/immutable feedback: `docs/liquid-contact-impulse.md`. Shared WGSL with pre-root overflow rejection, post-root same-encoder48B capture and isolated actual hollowJolt application. Contact/capillary require distinct queues. Actual20GPU/Jolt cases plus44legacyGPU,1592JS/build/assembly pass. Pressure/ordinary interleaving/pour/puddle/native/FPS open.

Weighted density-constraint reaction: `docs/liquid-density-contact-reaction.md`. Residual pseudo-time weights, mass/physicalDt, glass-only fixed-origin J/K; production root and11actualGPU cases,1597JS/build pass. Direct encode preallocation coefficient guard reviewed/fixed. DensityConstraint opt-in, not continuum pressure, ordinary Jolt interleaving/pour/puddle/native/FPS remain open. No public game release. Do not repeat Telegram diagnostic sends after confirmed recovery.

Ordinary Glass opt-in contact coupling: `docs/glass-world-reaction.md`. One Jolt substep -> accepted root/surface and immutable48B contact/density J/K -> actual body reaction -> next step. Per-step chronology and retryable dependency-ordered cleanup; real WASM removal/destruction faults covered. Cursor implementation and independent Codex source review completed. Full1602JS/build pass; actual ordinary WebGPU/Jolt nonzero impulse and mouse grab, no console errors.256x144 about60renders/s but0.5x simulation speed (host update median14.7/p9516.7ms). NEXT scheduling/solver cost preserving reaction order; pressure/capillarybody/pour/puddles/volume/native open. No public game deployment or Telegram diagnostic sends. Full goal active.

Latest coupled pour: `docs/glass-coupled-pour.md`. Active grab uses real support force on dynamic body; actual gravity snapshot is shared with liquid. Planner/packet use identical normalized quaternion arc, exact committed f32 words and unchanged tolerance. Cleanup attempts all vectors/retains primary error.1626JS/build pass. Actual browser lift0.09m/turn89.96deg,483finite particles retained,459floor contacts/no penetration; surface rejection step573/4.775s (root0/surface1), dense budget exhausted, console[]. Not visible-volume/puddle/FPS/native acceptance. Cursor547757c9 diagnostic completed; CodexParfit review completed/closed, findings fixed. Existing source4176/IAB2/tab14 retained. No live jobs/Telegram/public deploy. NEXT bounded spill representation plus cohesion/wetting/conservation. Full original goal OPEN.
