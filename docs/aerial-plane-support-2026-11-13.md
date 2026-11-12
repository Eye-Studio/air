# Grazing Surface Plane Support Candidate

Correction to an earlier chat hypothesis: aerial resolve does NOT integrate
primary sky. Its own-lane fallback and cloned compositor both require hit.t>0.
Primary sky belongs to Direct preparation. Thus103ms resolve cannot be labelled
sky cost. Separate surface eligibility causes are not counted in the retained
quarter trial; their actual pixel frequencies remain unknown.

Independent source review found raw neighbor depth capped at2m, even for a
single smooth grazing plane. Candidate08f61c88c on branch
codex/aerial-plane-support-candidate starts at quarter-policy9516f7a29.
Isolated checkout .air-agents/aerial-plane-support-20261113; NOT production.

Leader normal n and rays r0/r1 predict plane intersection:
t1=t0*dot(n,r0)/dot(n,r1). Both denominators require abs>=0.001 and matching
sign. Predicted distance must be positive finite. Metric residual remains
<=min(2m,1%leaderT); actual interlane distance remains within1%leaderT to bound
the existing homogeneous rescale. Existing normal0.9999, positive distance,
ring/water/atmosphere/bounds gates, finite RGB checks and canonical fallback
remain. No bindings, allocations or integrator quadrature changed.

This is a NEW approximate geometric support policy, not algebraic equivalence,
Sun-visibility certification or accepted radiance-error bound. Curvature and
shadow discontinuities need actual same-frame HDR/final-image evidence.

Independent worker extended the actual generated-WGSL scalar emulator, not a
duplicate eligibility function. Tests cover >2m grazing-plane acceptance,
>2m physical residual rejection, nearparallel/signchange and relative overflow.
Initial3emulator failures from missing new helper were repaired explicitly.
Coordinator moved helper compilation outside emulation loops; no shader change.
9source tests PASS/1optional Naga skip. Separate actual validator then accepted
all16runtime RGB full/pruned modules and unchanged integration function bodies:
node tools/aerial-plane-source-audit.mjs <candidate-root> native/target/debug/wgsl-validate.exe
One further raw-source Naga variant-matrix test passed separately. No GPU job.

Before GPU execution: require the original twelve-state same-frame HDR RGB
abs1e-4+relative1% gate, full12display1LSB/exactalpha gate, then ALL original
ABBAAB drift/median/P95/fence/resource gates plus mixed-quarter horizon benefit.
Unlike CPU-policy-only qualification, changed WGSL requires NEW HDR evidence.
No performance acceptance from source tests, no unchanged rejected trial rerun,
no promotion/default change until these gates actually pass. Next implementation
can gather quality after timed cohorts on the same prepared RHI, keeping HDR
comparison work entirely outside performance samples to avoid duplicate startup.

Implemented before execution: AIR_ROCKET_AERIAL_POST_COST_HDR=1 requires COST
and installs the capture observer ONLY after all timed cohorts and display
controls. It disables manual field selection, captures12same-frame HDR pairs,
and retains quality rejection as data. Verifier --plane-support mandates fresh
raw HDR replay and exact candidate builder SHA256
8fdb15eedf26801b30bf11b0b956ead186ccdaf886c51ea20f172d0e2b2a26f5,
plus authenticated quarter-policy delta; every other runtime source/frame/asset
must still match the original reference. Invalid standalone/nonboolean flags
reject before GPU/files. Seven focused lifecycle/verifier/CLI tests PASS.
Owner success alone cannot accept a rejected quality pair. No measured cohort
contains HDR comparison work; original cost evaluator rejects that pass name.
