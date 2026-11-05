# Air Local Patch

Optional DX12 API-wall attribution2026-11-05: feature `air-compile-timing` plus
exact AIR_DX12_COMPILE_PHASES=specularSolarLighting gates HLSL lowering, actual
DXC/FXC wrapper and CreateComputePipelineState scopes. Default compiled OUT;
no shader, compiler flags, validation, synchronization or cache-policy change.
Unfinished scopes emit aborted; failed scopes are not accepted. Native mapping,
actual OFF/ON identical-output evidence and debug-vs-Chrome limits:
docs/dx12-compile-phases-2026-11-05.md in repo root. API walls are not internal
compiler/driver profiling or a startup/FPS improvement.

Unmodified source: crates.io wgpu-hal 24.0.4, with its original MIT/Apache
licenses and upstream revision in `.cargo_vcs_info.json`.

Vulkan submission compatibility2026-11-04: `src/vulkan/mod.rs` supplies one
ignored zero wait value for every binary wait semaphore when the timeline
submit extension is present. All current queue waits are binary acquire/relay
semaphores; timeline signal values remain unchanged. Old Android GFXStream
dereferenced the absent wait array on first surface submission. This retains
timeline synchronization rather than disabling it or changing driver settings.
Vulkan permits these ignored values; emulator acceptance is recorded separately
in docs/android-gradle-host-2026-11-04.md. No performance improvement claimed.

Default runtime implementation delta: `src/dx12/command.rs`, `transition_textures`.
When old/new D3D12 states are both UNORDERED_ACCESS, emit the UAV barrier for
all tracked storage transitions, not only `TextureUses::STORAGE_READ_WRITE`.
wgpu-core tracks write-only to read-only texture dependencies, but both map
to UAV in this backend, so the former branch silently discarded the barrier.
That D3D12 correction changes no shader, public API, Vulkan/Metal behavior,
polling or submission policy.

Additional diagnostic-only patch2026-11-04: optional `air-pipeline-statistics`
Cargo feature in the active normalized manifest. Default OFF; original upstream
Cargo.toml.orig remains a provenance copy. Vulkan adapter/device/mod code enables
VK_KHR_pipeline_executable_properties only for explicit process-local
AIR_VK_PIPELINE_EXECUTABLE_STATS=specularExpand selection. Existing device features,
extensions and actual lowering are preserved; only selected pipeline statistics
are captured, with explicit missing/error reporting. No ordinary game flags or
global counter/driver/security settings change. Native opt-in feature/compile-only
probe and actual acceptance/limits: docs/vulkan-executable-statistics-2026-11-04.md.
The raw local-memory counter is anomalous; do not claim a spill/occupancy diagnosis.

Explicit additional AIR_VK_PIPELINE_INTERNAL_REPRESENTATIONS=1 requests the
selected pipeline's internal representations. Count32per executable/payload16MiB
cumulative bounds, strict UTF-8/NUL and no partial/retry acceptance; binaries
retain metadata only. Imported devices and ordinary defaults remain disabled.
Actual NVIDIA617.42 returned zero representations/unavailable, NOT assembly.
Pure admission helpers are shared with native replay tests, not copied there.
Receipt: docs/vulkan-internal-representations-2026-11-04.md. No driver, counter,
security or Nsight license/install changes; no runtime performance claim.

Reproduce with the ignored `native_storage_image_chain_gpu` and
`native_planet_atmosphere_gpu` tests in `src/gfx/atmosphere_gpu_tests.rs`.
Set AIR_GPU_BACKEND=dx12 and AIR_DXC_DIRECTORY to SDK x64 containing both
dxcompiler.dll and dxil.dll. No AIR_GPU_OUTPUT_* diagnostics are needed.
Evidence and limits: `docs/dx12-output-isolation-2026-10-25.md` in repo root.

Remove this vendor override only after a replacement wgpu version passes the
producer/consumer chain, full native frame and cross-backend HDR checks.
