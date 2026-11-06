# Air Local Patch

DX12 opt-in compile phase diagnostics2026-11-06: `src/dx12/device.rs`
uses the existing `Instant` import and lazy `Option<Instant>` clocks gated by
BOTH exact `AIR_REPLAY_COMPILE_PHASES=1` and
`log::log_enabled!(target: "air::compile_phase", log::Level::Info)`. General
Info logging alone does not activate them. With either gate disabled, these
diagnostics sample no timestamps and emit no logs.
Records use `air_compile_phase phase=... stage={:?} elapsed_ms=...`:

- `hlsl_prepare`: starts at `load_shader` entry, includes fragment entry,
  overrides, options, HLSL writing and entry lookup, ends before bytecode work.
  Stage is Debug-formatted `source_name`. Early preparation errors retain the
  original propagation and do not produce an incomplete preparation record.
- `bytecode_compile`: brackets the actual DXC or FXC call, adds `compiler=dxc`
  or `compiler=fxc`, and reports returned success or failure before propagation.
- `pso_create`: compute only, brackets `CreateComputePipelineState` after
  descriptor preparation, uses Debug-formatted `desc.label`, and reports before
  blob destruction and the original PSO error mapping.

Compiler selection/arguments, descriptor fields, cleanup, error behavior,
shader math, ABI, resources and scheduling are unchanged. No new HLSL dump,
file output or dependency is added. The upstream general-target generated-HLSL
log still exists: enable ONLY `air::compile_phase` through the coordinator's
explicitly gated replay logger, not blanket Info logging. Replay is not patched
here. These are host wall-clock intervals, not GPU timings; logging overhead
and unlabeled stages remain caveats. DX12 only; no Vulkan/Metal/browser change
or MetalFX support. Source contracts: `node --test tests/dx12-compile-phases.test.mjs`.
Node checks do not compile Rust or establish GPU/runtime/performance acceptance;
the coordinator owns logger integration, builds and actual GPU measurements.

Unmodified source: crates.io wgpu-hal 24.0.4, with its original MIT/Apache
licenses and upstream revision in `.cargo_vcs_info.json`.

Vulkan submission compatibility2026-11-06: `src/vulkan/mod.rs` supplies one
ignored zero wait value per binary wait semaphore when timeline submit metadata
is present. All current waits are binary acquire/relay semaphores; timeline
signal values are unchanged. Old Android GFXStream dereferences an absent wait
array on first surface submission. Future timeline waits require actual values.
Historical research emulator evidence: android-gradle-host-2026-11-04.md in that
branch; current integration: docs/android-host-main-2026-11-06.md. Not an FPS fix.

DX12 implementation delta: `src/dx12/command.rs`, `transition_textures`.
When old/new D3D12 states are both UNORDERED_ACCESS, emit the UAV barrier for
all tracked storage transitions, not only `TextureUses::STORAGE_READ_WRITE`.
wgpu-core tracks write-only to read-only texture dependencies, but both map
to UAV in this backend, so the former branch silently discarded the barrier.
The DX12 delta changes no shader, public API, Metal code or polling policy.

Reproduce with the ignored `native_storage_image_chain_gpu` and
`native_planet_atmosphere_gpu` tests in `src/gfx/atmosphere_gpu_tests.rs`.
Set AIR_GPU_BACKEND=dx12 and AIR_DXC_DIRECTORY to SDK x64 containing both
dxcompiler.dll and dxil.dll. No AIR_GPU_OUTPUT_* diagnostics are needed.
Evidence and limits: `docs/dx12-output-isolation-2026-10-25.md` in repo root.

Remove this vendor override only after a replacement wgpu version passes the
producer/consumer chain, full native frame and cross-backend HDR checks.
