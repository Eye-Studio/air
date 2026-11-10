# Default Direct Finite Local Relief

## Implementation

`tools/research/default-local-segment.mjs` now adapts finite local traversal to
the ordinary five-stage dry Direct graph. It does not activate the experimental
18-module query graph. Only `direct-lighting.wgsl` changes; the 16-byte compact
record, five dispatch stages, other modules and bindings remain byte-identical.
The runtime factory is NOT changed or enabled by this experiment.

The wrapper sets an invocation-private cutoff before the canonical body query
and clears its enable flag immediately afterwards, preserving later sky queries.
Only headlamp hard/sampled/analytic and line sample local call sites use it.
Analytic line mode has no body query; it acquires none here. Pruned `softShadow`
is not a required call-site anchor. Independent Codex reviewer Singer confirmed
these active sites and root/masking/distance constraints; no paid Cursor task
was run because its provider circuit breaker remains closed.

Natural ray steps, conservative retries, tolerance tests and crossing/root
interpolation remain unchanged. Exit only at shell entry beyond the finite
cutoff or after all original hit tests on the first natural step beyond it.
Do not clamp `maxT`, change biased origin/direction, or search for a later root
after a canonical nearest root ignored by the strict `.015` consumer threshold.
Masking and explicit terrain selection are unchanged. Source-drift checks fail
closed. Complete byte reversal proves unrelated WGSL is untouched.

## Executed Evidence

Owned child28020 / session58190 exited0 after199.532s, no deadline expiry.
NVIDIA RTX3060Ti / D3D12 driver32.0.16.2114. Actual Earth primary tracing and
both full five-stage Direct owners executed, not a substituted local function.
32 complete HDR output buffers match bit-for-bit across hard0, sampled2,
analytic3 and headlamp-off, four alternated measured repetitions per variant.
Actual primary/local-light witnesses and raw timestamp pairs are retained.
GPU errors0. Existing Chrome/GROUND workloads were not touched.

| Mode | Default Median ms | Candidate Median ms |
| --- | ---: | ---: |
| Hard0 | 13.598720 | 10.092544 |
| Sampled2 | 20.643840 | 9.797632 |
| Analytic3 | 4.882432 | 3.342336 |
| Headlamp off | 2.097152 | 1.900544 |

All four meet the existing <= default*1.10+.15ms pass budget. These are controlled
Direct-only measurements under other Chrome load, NOT whole-game FPS, a native
window or a steady-state presentation benchmark. No character, real material
atlas, postprocessing or actual line-light execution is included.

Compiler results are still unacceptable for a release: primary11.206s,
defaultPrepare67.725s, defaultLighting29.392s, solarVisibility17.522s,
solarLighting7.154s. Changed localLighting48.581s. Unchanged candidate modules
reuse identical pipelines in the same process; those cache hits are NOT proof
of persistent browser shader caching or cold compile acceptance.

`tools/pack-default-local-segment-evidence.mjs` checks terminal ownership,
all retained hashes, source/manifest correspondence to current generation,
every full buffer and raw timestamp before packing. Artifact:
`docs/evidence/default-local-segment-20261110/qualification.zip`,12,497,918B,
SHA256 `3bba9e860e7bb675662ef6ca6e284ff5c8d0504ff1381c495a869ef931ab24f8`.
Source/Naga/evidence tests10PASS; with preceding query-graph source tests38PASS.

## Acceptance Still Open

No runtime activation, default setting change or deployment. The actual relief
fixture is ETOPOversion1; detailed point tiers v3/v4 and seams are unqualified.
Line-light source passes Naga, not executed line-light GPU qualification.
Compiler regression is explicit, not hidden by the GPU-time improvement.
Next compare the real admitted relief source capability rather than broad full
source on overview data, then qualify detailed tiers or retain original traversal
there. Preserve the user requirement for quick compilation and all feature
toggles. Do not promote solely because this Direct-only cost gate passes.
Published/local runtime remains5d7cdb86d (daylight stars fix).

Current capability audit: `env/browser/relief-source-policy.mjs` admits ordinary
adaptive v3/v4 for Earth, but overview/missing startup packets deliberately stay
`full`. `rhi/webgpu-pro-pipelines.js` owns atomic capability banks; downgrading
an already detailed bank to overview resolves to full. The experiment above
therefore used full source on v1 data. An overview-only probe would be a DISTINCT
source/cost experiment, not evidence that this measured full shader is fast to
compile. Do not simply force an overview bank and silently reject detailed uploads.
Final admission guards were tightened after the GPU run; they do not alter emitted
WGSL. Final focused source/Naga/archive suite10PASS after that tightening.

Full regression suite:6568tests/6530PASS/38skipped/0fail in273.979s, session21703
terminalexit0. Then serial offline `cargo check --manifest-path native/Cargo.toml
--bin gl-native` PASS7.87s with58existing warnings. Logs:
`.air-agents/default-local-segment-full-tests-20261110.log` and
`.air-agents/default-local-segment-native-check-20261110.log`.
No owned GPU, test or specialist worker remains live; the existing HTTPS service
and the user's untouched applications are not cleanup targets.
