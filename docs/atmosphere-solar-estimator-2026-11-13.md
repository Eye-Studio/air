# Solar Quadrature Estimator: OFF Prototype

The expensive finite-primary integral has12solar visibility/optical-depth queries.
`shaders/webgpu/atmosphere-solar-estimator.mjs` appends a separate helper without
changing canonical, sky, secondary or point-origin functions. It retains every
ordered density/extinction update; the selected sample saves its position,
PRE-update view transmission and original segment scatter. One solar query is
executed AFTER the cheap loop, retaining the sunless guard. This avoids placing
12divergent expensive call positions across a GPU wave.

If fixed quadrature contributions are C0..C11 and K is conditionally uniform on
0..11, E[12*C_K]=sum(C_i) in real arithmetic. This is NOT an unbiased estimator
of the continuous integral, a bit-exact F32 sum or proof of an implemented RNG.
Conditional uniformity must hold given ray/jitter/scene inputs. Invalid phase
returns identity with phaseValid=false; caller must fall back/invalidate rather
than accept it as physical light. Caller also owns finite positive path inputs.
Original source expressions and guards are pinned; source drift rejects.

## Numeric Evidence

One actual RTX component run exited0 in692ms with no GPU errors. Seven cases:
all lit, blocked, alternating mask, one lit stratum, sunless, disabled atmosphere,
dense atmosphere. It uses actual runtime RGB/sunless arithmetic and80B runtime
physical inputs, but SYNTHETIC visibility bands, not planetary terrain.

Reference has12solar intersection calls; each valid phase has1 (both0when
sunless/disabled). All12phase transmissions match reference bits. Their mean
scatter differs by at most4.78e-8relative. The pre-run gate was64*2^-23relative,
not fitted to results. Blocked/sunless/disabled scatter is zero. Every phase is
finite/nonnegative, invalid phase12 has S=0/T=1/statusfalse/noquery, indices/magic
and untouched output tail pass. Six source/Naga/raw-evidence tests pass.

Archive `docs/evidence/atmosphere-solar-estimator-20261113/gpu.zip` retains
13247bytes of full executed WGSL, physical inputs, raw outputs, protocol/report
and source snapshots. Independent review requested stronger per-phase/invalid
checks; those were replayed from retained outputs without a GPU rerun or gate
change. The tool's validation-only follow-up is newer than its archived runner.

## Not Yet An Engine Feature

There is no registration, pass owner, setting, random phase producer, history or
reprojection. Per-frame estimates may be noisy or12times brighter; half-float
overflow/clipping would bias them. Accumulate linear HDR scattering BEFORE
exposure/tone mapping; preserve deterministic transmission. Validate finite-range
storage, independent phase distribution, camera/ray changes, moving silhouettes,
Sun/world changes, disocclusion/cuts/resize/rebase and history invalidation.

Next acceptance is static transport-history convergence with real varied rays,
then moving-image quality and same-scene whole-frame cost. One query call site
does not establish a GPU speedup,100FPS, browser/native parity or default safety.
Current production stays unchanged; broad performance goal remains open.
