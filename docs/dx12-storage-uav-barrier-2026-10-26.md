# DX12 Storage Image Ordering Fix

## Implementation And Invariant

`native/Cargo.toml` overrides wgpu-hal24.0.4 with the reproducible local source
in `native/vendor/wgpu-hal`. Original licenses and upstream revision
993fc39b07e8a4418a15043265298d7bc016d059 are retained. Hash comparison against
the installed crates.io package found only AIR-PATCH.md added and
src/dx12/command.rs changed. Cargo.lock now resolves that local patch.

In `transition_textures`, wgpu-hal maps storage read-only/write-only/read-write
to D3D12 UNORDERED_ACCESS. Its old same-state barrier branch checked only
`from == STORAGE_READ_WRITE`, discarding tracked write-only -> read-only
dependencies. The patch emits a UAV barrier whenever the tracked transition
has equal D3D12 states and that state is UNORDERED_ACCESS. Actual state changes
retain the existing transition-barrier path. No public API/ABI, shader source,
Vulkan/Metal implementation, quality setting, submit policy or CPU wait changed.

Upstream source context:
https://github.com/gfx-rs/wgpu/blob/993fc39b07e8a4418a15043265298d7bc016d059/wgpu-hal/src/dx12/command.rs
Microsoft UAV synchronization contract:
https://github.com/microsoft/DirectX-Specs/blob/master/d3d/D3D12EnhancedBarriers.md

## Executed Evidence

All runs on NVIDIA RTX3060Ti, DX12 using SDK10.0.26100.0 x64 DXC.
No AIR_GPU_OUTPUT_REPEAT_MODE or failure-override is required by the fixed path.
These are real GPU dispatch/readbacks, not assembly or pipeline-only checks.

- Before patch: new ignored `native_storage_image_chain_gpu` fails first pixel,
  expected[1,1,.5,1], actual[0,0,0,0];6.93s, dx12-storage-chain.log.
- After patch: same witness passes16 positive and4 omitted-producer controls,
  13x9 pixels/partial groups,4 fresh allocations each with repeated reuse.
  Producer -> intermediate -> final are separate compute passes in ONE encoder
  and ONE submit, all images cleared before every iteration.11.94s,
  dx12-storage-chain-patched.log. Vulkan also passes1.12s,
  vulkan-storage-chain-patched.log.
- Original `native_planet_atmosphere_gpu` now passes ordinary single-submit
  identity/on/off/legacy/replay gates6.91s: dx12-atmosphere-uav-patched.log.
  Orbit on mean[.4023646,.64898,1.0067108], off[.10503055,.10503055,.10503055].
- New `native_atmosphere_cross_backend_gpu` compares ALL RGBA pixels for seven
  surface/orbit/on/off/legacy/replay cases, requires normal single-submit path,
  and preserves independent Output identity checks. Vulkan then DX12 PASS17.37s.
  Cases0/1/2/4/5 exact;3/6 max HDR error.001953125, within per-channel
  .002 + .002*abs(reference). Log atmosphere-hdr-cross-backend-uav.log.
- `run-native.ps1 -CheckOnly` all-targets PASS; regular `-TestOnly`68pass16ignored,
  no failures. Logs native-uav-all-targets-check.log/native-uav-regular-tests.log.

Logs above are local `.air-agents/` evidence, not portable source artifacts.
Reproduce ignored tests with cargo test --offline --manifest-path native/Cargo.toml
--bin gl-native --features native-jolt <test-name> -- --ignored --nocapture.
Use AIR_GPU_BACKEND=dx12 or vulkan for single-backend tests; configure
AIR_DXC_DIRECTORY with SDK dxcompiler.dll/dxil.dll for DX12. Cross-backend test
selects both adapters internally and only applies DXC configuration to DX12.

Codex Planck independently reviewed installed core24.0.5/hal24.0.4 barrier paths,
found the concrete omission, and closed. No worker GPU/builds or edits; coordinator
implemented and executed the witness/patch/parity checks. No paid retry.

## Acceptance Limits

This resolves the reproduced storage-chain and atmosphere/Output DX12 defect;
it is not proof every native scene or graphics feature matches the browser.
No ordinary app window was restarted or visually inspected after this patch,
no FPS claim, no live XR/Metal/M4 acceptance. Existing native menu process and
HTTPS server preserved. Browser bundle is unchanged, so no web deployment is
needed for this native-only change. Full platform/game/water/world goal remains.

Remove the local dependency override only after a replacement backend passes
the chain and complete per-pixel HDR checks. Do not replace this barrier with
duplicate Output rendering, per-frame blocking waits, or device recreation.
