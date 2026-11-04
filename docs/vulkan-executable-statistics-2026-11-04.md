# Actual Vulkan Executable Statistics

## Supported Existing Toolchain

After closing GPU replay, ran existing `C:/Windows/System32/vulkaninfo.exe --text`.
It returned exit0: RTX3060Ti, NVIDIA617.42,
VK_KHR_pipeline_executable_properties revision1/pipelineExecutableInfo=true.
Full output stays ignored because it contains unrelated machine/adapter identity
data. Only generic GPU/driver/capability fields are in tracked evidence. No SDK,
driver, DLL or application was installed; no counter permission/security/runtime
setting was changed, and no Nsight EULA was accepted.

## Opt-In Vendor Path

`native/vendor/wgpu-hal` adds optional feature `air-pipeline-statistics` with
optional serde_json already present in the locked/cached dependency graph.
Native feature `vulkan-executable-statistics` activates it via the same patched
wgpu-hal24.0.4 crate, not a second Vulkan renderer or duplicate shader lowering.
Default feature is OFF. Without the feature, diagnostic fields/query code and
new device feature/extension selection are compiled out.

When compiled in, Adapter::open reads process-local
AIR_VK_PIPELINE_EXECUTABLE_STATS exactly once. Only `specularExpand` is accepted;
absent means disabled, invalid/unsupported selection reports an explicit failure.
It rechecks support, preserves all existing HAL required extensions/features,
and chains/enables pipelineExecutableInfo only on the selected diagnostic device.
Raw imported devices remain disabled. Selection is retained per device, never
reread for individual pipelines. Exact-label Expand creation alone adds
CAPTURE_STATISTICS_KHR, preserving actual HAL Naga/SPIR-V/lowering/layout flags.

Immediately after pipeline creation, standard Ash APIs query executable properties
and every statistic. One AIR_PIPELINE_STATISTICS JSON line retains name,
description, subgroup size, declared format/raw format and correctly selected union
value. Unknown/nonfinite/missing/query errors are explicit; absent counters never
become zero. A failed report fails the selected pipeline rather than certifying
missing data. No internal representations, SASS text or runtime counters are read.

`native/src/bin/specular-replay.rs` mode `compile-expand-stats` requires Vulkan,
the diagnostic Cargo feature and exact process selection. It loads the real
captured bank/layouts and compiles ONLY original Expand. Other four stages are
not compiled and there are NO dispatches, image/FPS or timing acceptance.

```powershell
$env:AIR_VK_PIPELINE_EXECUTABLE_STATS='specularExpand'
cargo run --offline --manifest-path native/Cargo.toml --features vulkan-executable-statistics --bin specular-replay -- C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc vulkan compile-expand-stats
```

Use a process-local shell assignment, never a persistent user/system variable.
The ordinary native game/window and browser do not inherit this probe's setting.

## Actual Driver Report

Captured original Expand SHA-256
`3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859`.
Compile-only Vulkan run exit0, pipeline validation passes, one CS executable,
subgroupSize32. Reported UINT64 fields:

| Driver Statistic | Raw Value |
| --- | ---: |
| Register Count | 96 |
| Binary Size | 342912 |
| Stack Size | 0 |
| Local Memory Size | 68719476736 |
| Shared Memory Size | 5376 |

The driver's local-memory description says per-thread bytes, making64GiB/thread
implausible. Retain it RAW and flag interpretation as unverified: do not truncate
upper bits, replace with16/zero or claim proven spills. Cached Ash source confirms
the value union is zero-initialized and the typed UINT64 member is read, but that
does not establish the driver cause. Other counters are driver-reported, not an
independently disassembled register/occupancy measurement. No Chrome/D3D12/Metal
equivalence or dynamic bottleneck follows from these Vulkan compile properties.

`docs/evidence/vulkan-executable-statistics-20261104.json` retains the complete
filtered actual report, source hashes and invalid-selector result. Invalid
process selector `invalid-for-validation` returns exit1/device-request error,
not a silently enabled profile or a render. No immutable environment selection
changes occurred after device creation during the successful run.

## Checks And Limits

Feature-on offline checkPASS10.48s; actual feature-on compile-only run buildPASS
13.53s and selected pipeline203.8286ms. Feature-off ordinary gl-native checkPASS
10.20s,54existing warnings. Feature-on replay CPU tests6PASS/.04s. These checks
do not prove a new native rendered frame; the existing package was not restarted.
Shader assembly/Naga checks emitted by Cargo remain separate from API statistics.
One bounded Codex worker implemented four vendor files; coordinator reviewed,
integrated CLI/feature gating and ran actual acceptance. No paid Cursor retry.

This removes an installer dependency for obtaining STATIC pipeline information;
Nsight approval remains pending and dynamic hardware profiling is not replaced.
Next hypothesis can inspect lifetime of a full nearest Hit across the expensive
body query in traceOpaqueSceneResult: root is currently called after other Hit
fields are assembled. Merely moving that unconditional, read-only query before
those loops might reduce live state without changing its root interval or hit
application/tie order. It is UNRUN, not the closed nearest-hit endpoint clipping,
per-root cache, entry-load rewrite or pass fission. Audit the ledger/source before
choosing it, prove immutable inputs, then exact same-owner image/cost gates. No
automatic production/default promotion or physical-world/platform goal completion.
