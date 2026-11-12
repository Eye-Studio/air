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

## Actual Direct Result: No Compile Gain

Owned child6772/session71582 exited0 after242939.6704ms, without deadline or
GPU errors, on RTX3060Ti/D3D12. Original pipeline API104369.7099ms versus
headlamp-query-loop109563.0851ms, ratio1.0497594101: no observed improvement.
This is serial API wall time, not isolated compiler CPU or a cold-cache ratio.
Candidate dependencies were pruned with the actual production selector.

All26complete1024B continuation outputs match byte-exactly. Retained raw seeds,
G-buffers, uniforms, source hashes and each boundary's positive-light/shadow
witnesses independently replay. Coverage is INCOMPLETE: this first capture has
the old8boundary methods, omitting the F32 predecessor2.499999761581421.
The fixture now supports28cases and witnesses on every pair, but no second GPU
run was made. Do not present new fixture coverage as executed evidence.

Candidate stays OFF. No unchanged Direct rerun or speculative Specular compile:
the targeted compilation improvement was not observed. Real mesh/terrain,
full-RHI images/FPS, mobile/native and startup gates remain OPEN.

Archive102685B SHA256
`9fe8f7074d540d77f2a073d920de382e1cd36a59be25d7278195881eeb0908f7`:
`docs/evidence/headlamp-query-loop-direct-20261112`. Reader
`tools/headlamp-query-loop-evidence.mjs` reconstructs source and raw contracts;
`tools/archive-headlamp-query-loop.mjs` replays the reader before writing CAS.
Mutation tests reject changed source/output/uniform/activation/timing as well as
matching repinned outputs that erase a shadow witness or contain nonfinite data.
