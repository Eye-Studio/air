# Air Local Patch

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
