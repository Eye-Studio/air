# Regional Frame Cost Attribution

## Source And Measurement

Actual clean selected runtime f6d511377e2ae4095e706d3250343d7341125de8,
RTX3060Ti/D3D12, shared current Earth house/spheres/primary602 fine inputs,
256x192. Reflections and reflected shading explicitly ON; GI, water, clouds,
actor, real texture atlas, post and presentation absent.3342 active reflective
sphere pixels, not the workload of every ordinary game camera or resolution.
User Chrome tabs/windows/processes were not touched. No production source,
quality, resolution setting or shader changed, and no deployment this turn.

`tools/regional-reflection-frame-gpu.mjs` now supports timing the four normal
grouped passes and a diagnostic owner splitting only the five Specular leaves.
The normal comparison owner keeps its grouped schedule. Both use identical
pipelines; query instrumentation does not change shader math or bindings.
Raw timestamp pairs are authenticated and redecoded offline, not accepted from
reported durations alone. Positive outer/nested stage intervals are required;
quantized-zero tiny stages allowed. Timing artifacts/progress persist before
validation/output assertions, retaining failures instead of losing the sample.

## Paced Diagnostic Is Not Steady State

First grouped probe PID13344/session27171 exited0/27.066s. Its four grouped
passes measured resident median2.884ms, but the harness awaits CPU readbacks,
assertions and disk writes between frames. This cannot establish game FPS.
Second leaf probe PID27184/session98434 exited0/26.796s. Twenty balanced pairs
per terrain, four pairs excluded by the predeclared rule, sixteen retained.
Resident grouped median3.801ms, leaf-instrumented3.998ms, observed ratio1.052.
The retained resident P90 was10.224ms; grouped first-half median4.456ms versus
last-half3.539ms. Thus even the retained sample is NOT fully stationary. Do not
report a cold29ms-to-warm3ms GPU optimization: no renderer changed.

Retained leaf costs: Expand.590ms, Solar.492ms, local lighting.393ms. Individual
medians are not additive, and timestamp overhead/other app load affects them.
The first grouped-only archive remains a local intermediate; the second full
raw leaf receipt is tracked in docs/evidence/regional-leaf-cost-20261110/.
Archive14,426,578B SHA950afdeb98043e0c550fb189c1988dd71d32764e04e9898b55423e8e670b8197.

## Queued Measurement

New queued mode submits128 ordered frames per terrain before CPU readback:
64 balanced pairs, first16 pairs excluded a priori,48 retained per mode. No
per-frame NaN scratch/target poisoning or image copies in this sequence; the
earlier qualification frames still poison and exercise the normal controls.
Each frame resolves its timestamps to its OWN readback buffer before query
reuse. Only the final frame copies images/scratch, after which submission
stops before mapping the shared image readbacks. No scene physics/animation
or stochastic tick advancement is represented: this remains a frozen sequence.

Actual child5404/session43752 exited0/27.149s; GPU errors0. Resident grouped
median2.425ms/P902.818ms, range2.097..3.277ms; first/last halves both2.425ms.
No-resident-mesh median2.097ms/P902.556ms. Instrumented medians equal grouped
at the observed65.536us granularity; this does NOT prove zero overhead.

Resident leaf medians: primary.328ms, Direct.393ms, Specular Prepare.066ms,
Expand.393ms, local lighting.262ms, Solar.328ms, Compose.066ms, atmosphere.524ms.
Geometry search and reflected lighting are substantial together, but atmosphere
is material too. Do not extrapolate these small-resolution costs to game FPS.

All42 initial full output buffers and14 final queued output buffers match the
authenticated prior full GPU reference. The256 timing records are retained;
intermediate queued images are NOT retained or independently compared. Existing
OFF/omission/fine-reflection controls still pass. Queued archive14,488,385B,
SHA9539f9333aa61d0ddaa7de6f6b6b826a02f37e5e5dc28c54698fee075c7ebe15,
docs/evidence/regional-queued-cost-20261110/. Packer authenticates selected
sources/contracts and rederives distributions from every raw timestamp buffer.

## Checks And Next Action

Focused14PASS includes both archives, timestamp zero/reversal/escape/alias
negatives, invented durations, relabeled warmup, duplicate/missing tail and
wrong raw-file controls. Reviewer Kierkegaard identified missing timing checks
and delayed failure persistence; both addressed. Closed after read-only review.
No paid Cursor retry, all owned GPU/test/worker handles terminal.

Next use a representative ordinary-camera workload and render size, retaining
continuous submission and measured observer overhead. This fixture alone must
not justify another shader approximation or reopen rejected methods. Read
docs/ordinary-earth-cost-2026-11-03.md and renderer-candidate-decisions-2026-10-31.md
before changing reflected geometry/Solar/atmosphere work. Ordinary browser
image/console/FPS and native parity remain OPEN. Public/local f6d511377 remains;
the original complete project goal is ACTIVE, not achieved by profiling.
