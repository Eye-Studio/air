# Headlamp Query Closure Candidate

`shaders/webgpu/headlamp-query-loop-source.mjs` is OFF, with no renderer
registration, setting, resource, stage-count or platform ABI changes. It changes
only `headlampShadow`, retaining the original helper API. Dependency pruning
can remove its now-unused blocked helper. One shared reachable character/body
query site replaces cross-method sites; this is not proof of compiler IR size.

Hard mode retains primitive sphere/box early rejection. Sampled mode retains
four original disk rays and ordered accumulation. Analytic mode retains sphere
visibility then box multiplication, followed by character/body queries; it does
not acquire hard primitive rejection. Original method thresholds, including
exact2.5, distance cutoffs, analytic clamp and query ordering are preserved.

This differs from the prior line-light callsite loop and emitter-stage split.
Those results do not qualify this candidate. No unchanged GPU rerun was made.

## Checks

`node --test tests/headlamp-query-loop-source.test.mjs
tests/local-visibility-loop-source.test.mjs tests/reflection-startup-priority.test.mjs`
passed10tests. Actual shared Direct/Specular dry/wet generation is covered;
restoring the one modified function reconstructs the original source exactly.
Scalar stand-ins check query ordering, not vector/F32 or GPU equivalence.
Initial test adapter exhausted its heap because JavaScript function-scoped
`var` did not model WGSL block scope. The adapter now uses block-scoped locals
and bounded traces; no production renderer was involved in that failure.

`node tools/headlamp-query-loop-naga.mjs
.air-agents/startup-priority-20261112
.air-agents/headlamp-query-loop-naga-20261112
native/target/debug/wgsl-validate.exe` passed all4modules from selectedb2c293a2c.
Use a NEW output directory when reproducing; existing evidence is immutable.
Generated parameters and source hashes:
`docs/evidence/headlamp-query-loop-naga-20261112.json`.
The source tree's standard `node native/tools/validate-pro-passes.mjs` also
passed; that assembly check does not exercise this OFF transform.

## Next Gate

Compile matched actual Direct/Specular modules on the same GPU, then execute
complete continuation outputs with positive/blocked headlamp cases in every
method. Preserve wet paths and unrelated bytes. Only then test actual full-RHI
images, inclusive/steady cost and startup. No speed, browser FPS, mobile/native
parity, visual fix or deployment claim follows from source/Naga checks.
