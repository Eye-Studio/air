# Orbit indexed shadow BVH — isolated evidence (2026-12-03)

**Status:** Cursor worktree research only. Not defaults, not production `characterTris`,
not gameplay, not whole-graph FPS acceptance, not merge-ready.

## QA receipts (host)

| Log | Check |
| --- | --- |
| `D:/AirBmngSeamQA/indexed-bvh-orbit-frame-vulkan-paired.log` | `native_orbit_indexed_shadow_bvh_fixed_frame_gpu`, Vulkan, RTX 3060 Ti |
| `D:/AirBmngSeamQA/indexed-bvh-orbit-frame-dx12-paired.log` | Same test, DX12 |
| `D:/AirBmngSeamQA/indexed-bvh-baked-v5-cpu.log` | `benchmark_baked_v5_legacy_vs_indexed_refit_cpu` |
| `D:/AirBmngSeamQA/indexed-bvh-baked-v5-proof.log` | `baked_v5_indexed_oracle_full_mesh_bit_proof` |
| `D:/AirBmngSeamQA/indexed-bvh-shared-vulkan.log` | GPU query oracle, poses 0 and 20 |

Opt-in env: `AIR_ORBIT_INDEXED_SHADOW_BVH_AB=1`, `AIR_ORBIT_INDEXED_SHADOW_BVH_PAIRED=1`,
`AIR_NATIVE_SHADER_QA_ROOT` → orbit indexed-shadow manifest (22 stage overrides, compile line in logs).

## Fixed Orbit frame ABBA (whole-graph ms, indexed − legacy median)

| Block | Vulkan Δ | DX12 Δ |
| ---: | ---: | ---: |
| 0 | +1.018880 | +0.022016 |
| 1 | +0.225792 | +0.027136 |
| 2 | +0.223232 | +0.006144 |
| 3 | +0.034816 | −0.007168 |

Both backends: `primary hashes match`; final HDR **2 048 000** bytes byte-for-byte
(`legacyWords=3033592`, `indexedWords=1998274`). Timestamp paired blocks only; not FPS.

## CPU baked-v5 (21 pose windows, 3 models/orbit)

Legacy refit median **4.47875 ms** vs indexed **3.11360 ms** (`indexed-bvh-baked-v5-cpu.log`).
Bit proof: 21 `pose_cases`, 189 599 nodes, 94 800 tris (`indexed-bvh-baked-v5-proof.log`).

## Upload sizes (protocol vs QA frame test)

| Label | Bytes | Note |
| --- | ---: | --- |
| Indexed dynamic refit (protocol) | 5 338 668 (~5.34 MB) | `indexed_refit_transfer_bytes`; CPU JSON in both baked-v5 logs |
| Indexed full tagged GPU packet | 7 993 096 (~7.99 MB) | `indexedWords × 4`; header tag + shared slab |
| Legacy full packet | 12 134 368 | `legacy_refit_transfer_bytes` / `legacyWords × 4` |

Orbit paired GPU test calls `SceneBuffers::upload_character` with the **full** packed
`Vec<f32>` each arm (7.99 MB indexed vs 12.13 MB legacy), not a dynamic-only upload.

## Implementation touchpoints (this worktree)

- `native/src/character/bvh.rs` — indexed packet, CPU oracle, refit microbenchmark
- `native/src/gfx/orbit_fixed_frame_gpu_tests.rs` — fixed Orbit AB + paired timestamps
- `native/src/gfx/native_character.rs` — `pack_indexed_shadow_bvh_for_model` (test-only)
- `shaders/webgpu/ray-character.js`, `native/tools/assemble-shaders.mjs` — indexed WGSL path

Decode-only expand in CPU; **no scatter compute** refit in candidate. Shared Vulkan query
log reports indexed ABBA query slower than legacy (component timing, not frame proof).

## Unresolved gates (do not treat as closed)

1. **Fail-closed resident static suffix owner** — one-time topology/UV not proven resident
   under gameplay upload policy; current QA rewrites full buffer.
2. **Runtime CPU/GPU A/B** — fixed-scene harness only; no live Orbit session or Android proof.
3. **Promotion** — coordinator review; no merge from this receipt batch.

`website/docs/mechanisms.md` unchanged (internal evidence only).
