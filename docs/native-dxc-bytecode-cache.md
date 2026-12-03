# DX12 DXC Compute Bytecode Disk Cache (Opt-In QA)

## Status

Worktree-local **wgpu-hal vendor patch**; **not** default native behavior and **not**
release shipping. Ordinary DXC selection remains
[`native-dxc-policy-2026-10-26.md`](native-dxc-policy-2026-10-26.md) (`instance.rs`,
`dxc_discovery.rs`). This layer only avoids repeat **DXC `Compile`** work for
**compute** stages when an explicit cache directory is set.

## Control

| Variable | Effect |
| --- | --- |
| `AIR_DXC_BYTECODE_CACHE_DIR` | Non-empty absolute path enables disk cache; unset/empty = disabled (default). |
| `AIR_GPU_BACKEND=dx12` | Required backend for this path (with ordinary DXC pair discovery / `AIR_DXC_DIRECTORY`). |
| `AIR_DX12_COMPUTE_COMPILE_TIMING=1` | Optional CPU phase logs for compute compile (`shader_compile`, PSO, Naga HLSL); needs `RUST_LOG` at `wgpu_hal::dx12::compute_compile_timing=info`. |

No demo package, Android, browser, Vulkan, Metal, or FXC involvement. **PSO /
pipeline objects are not cached** — only the DXIL blob returned from DXC; Naga
HLSL emission and `CreateComputePipelineState` still run every time.

## Scope (what is cached)

- **In:** `compile_dxc` when `stage_bit == COMPUTE`, cache enabled, and dynamic
  DXC container has hashable `dxcompiler.dll` / `dxil.dll` paths.
- **Out:** FXC, non-compute stages, cache disabled, static DXC without library
  paths, missing/unreadable DLLs.

Compiler work is **Windows DXC on CPU** (dynamic DLLs). This is independent of
NVIDIA/CUDA GPU work; timing evidence below is CPU-side compile phases, not
in-game FPS.

## Data flow

1. Build DXC argv (`-E`, `-T`, `-HV 2018`, strictness, debug flags, optional
   `DXC_ARG_SKIP_VALIDATION` when a validator exists).
2. **Cache key** = SHA-256 over: format version byte `1`, UTF-8 HLSL source
   bytes, argv hash (each `PCWSTR` wchar + NUL, order-sensitive), SHA-256 of full
   `dxcompiler.dll` and `dxil.dll` (bounded 64 MiB each, **once per `DxcContainer`**
   via `OnceLock`), and `validator_present` byte.
3. **Hit:** load file → decode `AIRDXCV1` entry → verify embedded DXIL digest →
   `blob_from_cached_dxil` → `validate_dxil_blob`; on failure delete entry.
4. **Miss:** `IDxcCompiler3::Compile` → validate → `try_store` if enabled.

## On-disk format and limits

- Directory: user-provided; `create_dir_all` on store.
- Entry file name: 64 lowercase hex chars of cache key (dotfiles ignored in
  quota scan).
- Payload: magic `AIRDXCV1`, key, `u32` LE length, SHA-256 of DXIL, raw DXIL.
- Caps: 32 MiB/entry, 128 MiB total owned entries (excluding replacing key),
  64 MiB/DLL for identity hash.
- Store: `.air-dxc-store.lock` (Windows exclusive create / open), write
  `.{key}.{pid}.{seq}.tmp`, `sync_all`, `rename` to final; failed writes remove
  owned tmp only.

Source: `native/vendor/wgpu-hal/src/dx12/dxc_bytecode_cache.rs`,
`native/vendor/wgpu-hal/src/dx12/shader_compilation.rs` (`compile_dxc`,
`DxcContainer::cached_dll_hashes`).

## Module unit tests (source)

Round-trip encode/decode, argv stability, key sensitivity, tamper/trailing
rejection, quota scan ignores non-owned names, unique tmp names, Windows store
lock serialization — `#[cfg(test)]` in `dxc_bytecode_cache.rs`. Isolated
`cargo test` for vendor `wgpu-hal` was **not** run here (workspace/offline
resolution); coordinator runtime evidence below.

## Coordinator runtime evidence (RTX 3060 Ti, fixed Orbit HDR frame)

Same fixed Orbit acceptance frame; final HDR SHA-256 digest **`9e9a805e…`** (full
hex in coordinator log) stable across variants. Times are **compute compile CPU
phases** (`shader_compile` / related), not gameplay FPS; GPU driver cache not
controlled.

| Scenario | `shader_compile` (approx.) | HDR vs baseline |
| --- | --- | --- |
| Prior no-cache prototype | 95.32 s | reference |
| Optimized, cold cache dir | 88.73 s | match |
| Optimized, hot cache | 25.23 s | match |
| Wrong cache key / corrupt entry | 8.87 s (recompile) | byte-for-byte restored |
| Two processes, shared dir, one missing key | both pass | match; cache restored; no stray `.tmp` |

After one cold Orbit load: **19** cache files, **4 886 036** bytes payload plus
lock file; directory total within **128 MiB** accounting.

**Reproduce (internal QA):** set explicit test-only `AIR_DXC_BYTECODE_CACHE_DIR`,
`AIR_GPU_BACKEND=dx12`, valid DXC pair (`AIR_DXC_DIRECTORY` or packaged DLLs),
optional phase logging env vars above; run fixed Orbit GPU/HDR gate used for this
batch.

## Limits and open gates

- Not enabled by default; no publication-ready demo wiring.
- Vertex/fragment/mesh DXC compiles always cold (no cache hook).
- Directory quota may refuse new stores; no LRU eviction.
- Does not replace PSO creation cost or Naga HLSL generation time.
- No claim of universal sub-second startup, all scenes, or cross-machine cache
  portability without matching DLLs and sources.
- Browser WebGPU, Metal, Android DXC paths unchanged.
- Ordinary windowed gameplay FPS and cold-first-launch acceptance remain open
  outside this isolated Orbit HDR gate.

## Related

- DXC discovery policy: [`native-dxc-policy-2026-10-26.md`](native-dxc-policy-2026-10-26.md)
- Demo DXC pair staging (separate): [`windows-demo-package-2026-11-06.md`](windows-demo-package-2026-11-06.md)
- Public summary: [`website/docs/mechanisms.md`](../website/docs/mechanisms.md)