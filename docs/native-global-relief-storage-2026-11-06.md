# Native Global Relief GPU Generations

## Resource Owner

`native/src/gfx/global_relief.rs` owns immutable storage snapshots: buffer,
validated world packet and monotonically increasing generation. A preparation
allocates off to the side, never writes the published buffer, and carries an
owner token plus base generation. Commit rejects stale/foreign candidates.
Body scope and device identity are fixed; byte limits are checked before GPU
allocation. Equal payload SHA reuses the immutable buffer, retaining the newly
published packet metadata. Disabling creates/reuses disabled storage instead of
clearing old buffers. Retained snapshots survive replacement and owner drop.

Consumers must bind global storage read-only. This is an owner/API invariant,
not hardware write protection against arbitrary custom GPU programs. Caller
world/scene transactions must still coordinate physics, props, capabilities and
GPU publication. Ordinary scenes do not instantiate this owner yet; its module
is intentionally retained as the next integration prerequisite.

No queue writes, readback, device polling or background tasks occur in the owner.
Allocation/device-loss failures remain GPU/RHI lifecycle concerns: this test did
not inject OOM/device loss or establish graceful recovery from them. Preflight
and stale/foreign rejection preserve the existing snapshot.

## Shared Shader Domain

GPU integration found a missing admission bound: the actual shared WGSL accepts
Lipschitz only in [1,10000], whereas initial native transfer admitted larger
finite values. `MAX_LIPSCHITZ` now belongs to the shared contract; Rust and the
transfer cooker reject unsupported fields instead of clamping their data.
Existing shared WGSL and ordinary browser producer math are unchanged.
Tests pin this limit to the real shader text and use a steep valid source grid
to prove that an unsupported derived field is rejected by transfer preparation.

## Actual GPU Evidence

`global_relief_gpu_tests.rs` appends a small QA entry to the actual generated
`global-relief-trace.wgsl`. The entry calls production `globalReliefHeaderOk`
and `globalReliefCoarseHeight`; it contains no alternative sampler. It uses
binding18 for the owned storage and separate input/output buffers at19/20.
Poisoned outputs detect missing writes; disabled snapshots must return a sentinel
without sampling. A QA entry using this binding does NOT install binding18 into
the ordinary native renderer's scene layouts or activate a world shader profile.

Actual RTX3060Ti, Vulkan driver621.14 and DX12 driver32.0.16.2114:

- Complete 9,331,264-byte GPU readbacks exactly equal the shared source packet.
- 72 f32-coordinate samples, poles/dateline/wrapped longitudes and ordinary sites.
  Predeclared absolute gate0.5m; actual maximum0.024794738739728928m on BOTH backends.
- Initial disabled, prepare-before-commit, active publication, equal-payload
  buffer reuse, stale/foreign candidate and foreign-device rejection verified.
- Different-body and actual device-limit rejection verified: a second device
  with 1024-byte storage-binding limit keeps its initialized disabled snapshot.
- Disable/re-publish, retained old active/disabled snapshots and owner drop
  remain readable and sample correctly. No validation errors in the scoped gate.

DX12 uses ordinary `instance::configure_descriptor`, forbids FXC fallback in
this gate, and HAL logged `Using DXC for shader compilation`. Selected Windows
SDK26100 compiler/validator paths are in the retained log. External OS module
inventory was not captured. Driver settings/counter access were not changed.
Blocking waits/maps are confined to the explicitly ignored GPU test.

Reproduce with existing actual transfer files from the previous milestone and
the tracked sampler fixture:

```text
AIR_RELIEF_TRANSFER_DIR=<actual manifest.json/payload.bin/sampler.json directory>
AIR_GPU_BACKEND=vulkan  # repeat with dx12 using ordinary installed DXC policy
cargo test --locked --offline --manifest-path native/Cargo.toml \
  --features native-jolt --lib native_global_relief_storage_gpu \
  -- --ignored --nocapture --test-threads=1
```

Evidence: `docs/evidence/global-relief-storage-20261106/acceptance.json`, full
compressed final Vulkan/DX12 logs and sampler.json. Receipt pins payload/source,
fixture and implementation hashes. Initial Vulkan gate passed; final successor
added device/body/limit negatives and max-error reporting, then both final
backends passed. Final DX12 added HAL logging to verify actual DXC use, not a
shader or tolerance change. No repeated unchanged failed trial or paid retry.

Checks: full Rust library203passed/27ignored; final Node3047passed/38skipped/
zero failures84.613s; native-Jolt alltargets check13.73sPASS; rustfmtPASS.
Independent bounded Codex worker implemented GPU tests; coordinator owns owner,
domain correction, compiler-policy wiring and extra negative cases. Worker closed.

Web build passed152.6s (local dirty6c9f25ce snapshot): app72b111e3f1,
character681dac9a87, stylesbe87a848e6. Readonlypreflight42134543573 found
20893588KiB<20971520; unchanged bounded retention42135000344 removed ONE old
unused Air release tag and restored21270544KiB, preserving ten latest and all
container-referenced images. No volume/container/threshold change. Actual public
delivery must be verified separately from this local build.

Delivery verified: revision14826672ded8b0fab0c3f7b24bb6b67192d00a47,
CI42135339214SUCCESS, trusted HTTPS revision/HTML/fivebundles/fourUIassetsPASS.
Public app783dce76f3/character681dac9a87. This does not activate ordinary native
global profiles or turn the sampler test into scene/FPS acceptance.

## Open Gates

No ordinary Earth/Orbit activation, geographic source acquisition, collision
migration, photo-atlas integration, body-ray intersection/normal acceptance,
M4/Metal/device parity or FPS claim. Next wire owned world generations and
capability-aware shader banks, starting with an Orbit consumer that cannot
replace Earth's actor support. Do not use successful buffer sampling as proof
that all world, physics and renderer owners already agree.
