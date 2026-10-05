# Coupled glass pour: controls fixed, surface acceptance open

Checkpoint 2026-10-05. This is not a playable puddle or native-parity release.

## Implementation

- `engine/physics/glass-vessel-controls.mjs`: active grab applies requested
  bottom-origin velocity at the COM plus a real support force
  `-gravity * gravityFactor / inverseMass`. Release adds no support. The body
  remains dynamic; no gravity disable, pose teleport or static-body substitution.
- `engine/game/glass-rigid-frame.mjs`: one actual Jolt gravity snapshot feeds
  both support and the liquid motion packet. Gravity is not hardcoded separately.
- `engine/water/vessel-motion.mjs` exports the normalized, shortest physical
  quaternion arc used by both planner and `motion-packet.mjs`. Raw committed
  f32 endpoints remain exact; the existing angular bound tolerance is unchanged.
  A measured raw-vs-normalized difference of 1.30645e-10 previously caused a
  false rejection at step525. Do not fix this by widening tolerances.
- Control allocation precedes mutation. Cleanup attempts all three vectors
  even if one destructor fails, retains the primary error, and poisons a body
  after a partial mutation/native cleanup fault.
- `engine/water/liquid-particle-census.mjs` validates active xyz data, counts
  floor contact and penetration, and measures support bounds/speed. Particle
  mass and represented volume are NOT optical mass or a puddle certificate.

## Reproduction And Evidence

Serve the source tree and open
`/tests/glass-coupled-pour-gpu.html?duration=6` in the existing browser.
The diagnostic uses real Jolt, fluid GPU root, immutable reaction feedback,
surface publication and per-step acceptance. It lifts for0.75s at0.12m/s,
turns for2s at-PI/4 rad/s, then holds. No pose teleport. Full particle readback
is diagnostic-only at checkpoints/rejection, not in production rendering.

Before correction the requested lift reached only0.0286755m and the held body
continued falling; raw quaternion arc rejection stopped step525 at4.375s.
Initial corrected5s run completed600steps, lifted about0.09m, turned89.96deg,
and retained483finite particles,464floor contacts and zero floor penetrations.
Atomic solver trajectories vary: this does not prove every5s run completes.

Final reviewed actual browser on NVIDIA Ampere rejected atstep573,4.775s:
root status0, surface status1, phase validate-publication; errors were NOT
shader compilation or device loss. The last coherent dense header was321x13x251
(1,047,423nodes), near the1,048,576-node budget. All483particles remained finite,
459touched floor and zero penetrated it. Empty browser warning/error logs.
Evidence: `.air-agents/glass-coupled-pour-reviewed-20261005.json` and its console
JSON. Earlier before/after witnesses are in the same ignored evidence directory.
The fail-stop remains intentional: submitted fluid is not silently rolled back.

Final `npm test`:1626passed,0failed,40.076s; `npm run build` passed.
Logs: `.air-agents/glass-pour-reviewed-{tests,build}-20261005.log`.
Tests include actual WASM hold/lift/release, nondefault gravity shared with
fluid, normalized-arc counterexample, allocation/destructor fault handling,
census validation and explicit staged controls. No FPS, optical volume,
visible-puddle, native or public-deployment acceptance is claimed.

## Review And Next Gate

Cursor scoped diagnostic worker547757c9 completed115.3s,2files/no scope
violations; reviewed integration added strict census/lifetime handling.
Codex Parfit source review completed/closed; shared-gravity divergence and
destructor error masking were fixed with tests. No live workers/retries.

Next: bounded sparse/mass-aware spill representation plus cohesive/wetting
physics and visible conserved puddles. Preserve particles, existing optical
errors and rejection gates. Increasing the dense budget, coarse voxels,
ballistic dots or a painted floor plane do not satisfy the requested water.
Full platform/audio/geo/lake/physics/refactoring goal remains open.
