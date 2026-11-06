# DX12 Compiler Versus GPU Pipeline Cost

## Implementation And Default Safety

The local wgpu-hal DX12 backend now has opt-in host timings for
`hlsl_prepare`, `bytecode_compile` (DXC/FXC) and `pso_create` (compute only).
Preparation includes overrides/options/HLSL writer/entry lookup; bytecode
compilation includes its existing validation/error handling. PSO timing excludes
descriptor preparation. These are host wall intervals, not GPU frame timings.

BOTH exact AIR_REPLAY_COMPILE_PHASES=1 and enabled Info target
`air::compile_phase` are required BEFORE sampling a timestamp. A target-only
draft was corrected during integration: ordinary native uses global Info, so
that alone must not activate diagnostics. Default app behavior remains unchanged.
The replay flag parser accepts absent/0/1 only, rejects invalid/non-Unicode
before loading capture/GPU, and configures Off globally/Info for this target
only. It never inherits RUST_LOG. Actual enabled run sets RUST_LOG=trace as a
negative control: no generated-HLSL dump or unrelated target appears.

No shader equations/ABI, compiler arguments, instance flags, resources,
descriptors, cleanup/error handling, cache policy or dispatches change.
Review caught an extracted unsafe borrow needing an explicit unsafe block;
fixed before final build/runtime. Root-signature owner and ManuallyDrop borrow
remain live through CreateComputePipelineState, bytecode cleanup still follows.

Implementation: `native/vendor/wgpu-hal/src/dx12/device.rs`, vendor AIR-PATCH.md,
`native/src/bin/specular-replay.rs`. Source tests and actual retained logs:
`tests/dx12-compile-phases.test.mjs`, existing replay timing tests, and
`docs/evidence/dx12-hal-compile-phases-20261106/`.

## Final Hardware Evidence

Same wrapped captureb2237574.../RTX3060Ti/SDK DXC,2draws/0reheats. Final offline
build11.71s; EXE SHA
`ce2be4d9f6698a5ff56abf97055c736e8fc100f0d29393e915d181502e5b4e5e`.
The target's prior API-phase EXE b83dcca5... was preserved/hash-checked at
`.air-agents/specular-replay-api-phases-20261106.exe` before rebuilding.
Old264770a8... remains separately preserved as documented earlier. Never reuse
old binary hashes or controls silently. Intermediate build logs are not final
runtime provenance; the retained summary uses final same-EXE enabled/disabled runs.

| Stage | HLSL preparation ms | DXC compile ms | GPU PSO creation ms |
| --- | ---: | ---: | ---: |
| Prepare | 1.480 | 29.051 | 0.503 |
| Expand | 9.521 | 2332.490 | 2.656 |
| Lighting | 6.365 | 3521.101 | 4.376 |
| Solar | 7.766 | 12409.115 | 10.045 |
| Compose | 1.737 | 42.338 | 0.551 |

All five named stages plus one unlabeled internal pipeline have three phase
records each. The unlabeled pipeline is NOT silently included as a game stage.
Final DX12 images retaine3aa17e0.../0nonfinite/original323browser differences;
disabled final Vulkan images retain6b935978.../0nonfinite/original460differences.
Strict childexit1 persists; wrapper completion is not image parity acceptance.
Disabled Vulkan contains zero inner timing/source logs. Earlier disabled DX12
check also retained its native output, but is not the final fixture/provenance.
Invalid flag fails before nonexistent capture loading, without GPU creation.

## Attribution And Next Decision

Actual reported instanceFlags=3, shaderDebug=true, validation=true. Local
`compile_dxc` checks DEBUG and adds DXC_ARG_DEBUG/SKIP_OPTIMIZATIONS; VALIDATION
is a separate flag. Replay currently uses InstanceDescriptor build defaults,
not flags.with_env. Thus these are DEBUG-mode DXC timings, not release-optimized
native or Chrome/Dawn/Tint timings. No debug/validation flag was disabled here.
Do not retroactively call the older component cost comparisons release/FPS
evidence; same-EXE relative gates remain limited to their actual configuration.

In THIS observed mode, Solar's roughly12.4s delay is inside the DXC wrapper,
not HLSL generation or CreateComputePipelineState. That wrapper includes bytecode
validation, so compiler optimization versus validation internals is not separated.
No cache clear/hit-miss control, repeated statistical compiler comparison,
ordinary browser startup or FPS acceptance. Do not blame GPU driver compilation
for this interval, or repeat rejected visibility/sky splits unchanged.
Next work must measure the intended production compiler configuration and its
actual source closure, preserving validation/robustness and full rendering;
it is not permission to disable safety or accept lower quality for fast compile.

One Codex specialist implemented/reviewed the scoped backend patch; coordinator
added replay integration, fixed dual gating, built and ran actual GPU controls.
Worker closed. No paid Cursor retry, new terminal windows, system/security,
clock, driver, cache or counter-policy changes. User restores counter policy
later, not confirmed. This diagnostic does NOT fix startup/FPS; no new deployment.
Public runtime remainsb58a9c823. Full original goal remains ACTIVE.
Final combined52focused tests PASS/0skips; diff check passes. No full web build
for this native diagnostic-only change.
