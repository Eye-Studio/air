# Explicit Capillary Runtime Coupling

## Implementation And Ownership

`rhi/liquid-capillary-gpu.mjs` encodes the verbatim surface-energy shader's
clear/contribution/force/publication dispatches followed by
`shaders/compute/liquid-capillary-kick.wgsl`. It never submits or reads particles
back. Six persistent buffers are reused serially; each encode creates distinct
mapped immutable energy48B and kick16B uniforms. Caller retires uniforms and
the encoder's buffers after its own fence or confirmed device loss.

`rhi/liquid-fluid-gpu.mjs::_encodeSubstep` first freezes original particles,
velocities and vessel, clears aggregate status only for the first substep,
then encodes capillary work. Only initial motion reads kicked velocities
`v+a*dt`; static correction and frame bridges retain their original bindings.
Velocity reconstruction already includes this drift: never apply the kick a
second time. Root failure is sticky across all substeps and rejects particles,
velocities, vessel and clock together. Capillary and pressure particle masses
must agree. No optical shader, iso threshold, pitch or density-iteration change.

The current explicit all-pairs energy encoder supports at most512 particles;
larger authoring rejects, never truncates neighbors. It uses3*spacing support,
not PBF's smaller neighborhood. This is an opt-in coupling, not an implicit
pressure/surface-tension solver or calibrated solid wetting model.

## Entry Points

`createGlassLiquidScene({surfaceTension:true})` authors spacing8mm,
mass0.000512kg, sigma0.072N/m, epsilon0.05. Browser Glass opts in with
`?glassCapillary=1` (append `&glassProfile=1` for GPU optical timestamps).
Default stays disabled while spill/volume acceptance is open. Native gameplay
does not yet schedule this stage; shader sharing is not native runtime parity.

Real regression pages served from repository root:
`/tests/liquid-capillary-gpu.html` and
`/tests/glass-pour-gpu.html?capillary=1`.

## Actual Browser GPU Evidence (2026-10-04)

RTX3060Ti: six numerical cases pass. Positive pair agrees with independent
f64 energy reference: maximum position error1.61365e-10m and velocity error
1.93417e-8m/s after dt1/120s. Zero sigma and pause retain exact particle state;
pause also retains vessel/clock. Injected second-substep rejection first sets
failure at dispatch63, after the first substep committed privately; committed
state remains bit-identical. Real force overflow and undersized kick capacity
also reject without publication. Console errors empty. Evidence:
`.air-agents/capillary-production-six-pass-20261004.json`.

Initial browser kick combined size predicate rejected despite all13 independent
guards passing. Boolean accumulation also failed; an integer mask passed only
with diagnostic stores and failed when those were removed. Direct entrypoint
rejection branches pass the UNMODIFIED production shader and negative controls.
All original predicates remain required. Do not treat instrumented success as
uninstrumented acceptance. Archived guard evidence lives under.air-agents;
the worker's original shader remains in its isolated snapshot.

## Remaining Physical Gates

The real483-particle pour still fails surface reconstruction at frame193 while
fluid root and capillary flags remain0. At t4s443particles contact floor,
441centers lie below iso,39nodes exceed it. Support bounds require about
1065120nodes above the1048576 allocation. Witness:
`.air-agents/glass-capillary-real-pour-20261004.json`.
This does NOT establish a persistent visible puddle or improved full-pour cost.
No blind lower-iso, force clamp, coarser pitch or enlarged dense budget was used.

Next: mass-aware local/adaptive reconstruction that represents sparse drops and
thin films without allocating the empty global AABB. Retain solid clipping and
visible-volume proof, then test pressure/energy timestep convergence and boundary
wetting. Isolated particles outside support have zero capillary force; conservative
pair forces do not imply energy or momentum conservation after PBF/contact.
The84ms characteristic capillary scale is not a proven stable timestep bound.

Cursor adapter worker completed120.765s/three allowed files/no violations;
coordinator integrated after absent-file checks and fixed the browser guard.
Codex Arendt independently reviewed coupling/timestep/rollback contracts and
was closed. Full1269JS tests pass; build passes. Actual GPU evidence, authored
volume, visual quality, gameplay FPS and native acceptance remain distinct gates.

Actual local gameplay with glassCapillary=1/profile ran beyond306simulation
seconds,512x288/2475nodes, console errors[]. Rolling120samples: optical GPU
median5.701632ms/p956.684672ms, update+queue+feedback median21.3ms/p9522.8ms;
instantaneous HUD about40completed draws/s. Total dropped0.243s includes this
non-isolated session; no matched speedup or final fluid performance claim.
Image/metrics: .air-agents/glass-capillary-game-20261004.png and
.air-agents/glass-capillary-game-metrics-20261004.json.
