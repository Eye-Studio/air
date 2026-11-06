# Captured Shader Compilation API Phases

## Implementation

`native/src/bin/specular-replay.rs` retains compileWallMs and adds
shaderModuleWallMs, pipelineCreateWallMs and pipelineWaitWallMs. Four monotonic
timestamps partition the same interval at the existing module/pipeline/poll
boundaries. No descriptor, shader source, argument, resource, submission or
error-scope changes. Total ends after the existing poll, before JSON reporting.
These are API wall intervals: asynchronous work may spill between phases.
They are NOT isolated Naga, bytecode-compiler or GPU-driver measurements.

The previous measured EXE SHA
`264770a8286b80ee756e0513354f008d252549b2455772868ac59c85a20997fd`
was hash-checked and preserved BEFORE rebuilding the existing Cargo target:
`.air-agents/specular-replay-pre-phase-20261106.exe`.
Existing target debug/specular-replay.exe NOW has SHA
`b83dcca5ca035cd8364076af47fccf087d74e21aa7ce9ba0f1f5bf4b23c28462`.
Do not cite its old hash or compare a new arm against an old-EXE control without
a new same-EXE baseline. The preserved binary is local QA, not a shipped asset.
Offline build passed34.40s with existing warnings and all generated shader
validation. This builds the replay diagnostic, not the ordinary application.

## Actual RTX3060Ti Observations

Same published-wrap capture SHA
`b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d`,
two draws, no reheats. Vulkan then DX12, serialized. No cache clearing, driver,
clock, permission or security changes. Cache hit/miss is NOT directly observed;
these are NOT controlled cold-start or backend speed comparisons.

| Stage | Vulkan module ms | Vulkan pipeline ms | DX12 module ms | DX12 pipeline ms |
| --- | ---: | ---: | ---: | ---: |
| Prepare | 6.6201 | 5.6288 | 6.6593 | 32.4883 |
| Expand | 75.6400 | 126.4092 | 73.6079 | 2253.8217 |
| Lighting | 46.4900 | 62.5921 | 47.4317 | 3519.8358 |
| Solar | 56.5412 | 98.5091 | 65.7294 | 12267.3532 |
| Compose | 7.6100 | 6.0908 | 11.4575 | 56.2248 |

Each observed poll is below0.030ms. Total5stage API intervals: Vulkan492.2752ms,
DX1218334.7272ms. Fast repeat Vulkan does not erase earlier23..26s Solar
observations or prove cold startup fixed. DX12 uses discovered SDK DXC, not FXC.

Local backend source `native/vendor/wgpu-hal/src/dx12/device.rs::load_shader`
performs Naga HLSL generation and DXC/FXC compilation inside pipeline creation;
create_compute_pipeline then calls CreateComputePipelineState. Thus12.267s is
NOT proven driver time or DXC time. Next attribution must separate these actual
backend boundaries before choosing another shader split. Rejected visibility/
sky splits in docs/specular-solar-splits-2026-10-28.md remain closed unchanged.

Both Vulkan images retain6b935978.../0nonfinite/original460browser differences;
both DX12 images retaine3aa17e0.../0nonfinite/original323browser differences.
Strict replay childexit1 remains; wrapper completion is not browser parity.
No FPS/visual acceptance or new public runtime. Raw compressed build/backend
logs and checked generated summary: `docs/evidence/specular-compile-phases-20261106/`.

Four tests cover exact source boundaries, contiguous partition/legacy total,
validation/error-scope retention and actual five-stage sums/two native outputs
on both backends. Independent Codex implementation/final bounded review found
no actionable issue; coordinator built and ran hardware checks. No paid Cursor
retry or terminal windows. All owned build/GPU processes terminal. Full original
performance/geography/water/platform goal remains ACTIVE.
