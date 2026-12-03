# Direct Compact Compile Investigation (2026-12-03)

## Decision

Docs-only milestone: no runtime, build, browser, GPU, or deploy changes in this step.

**Existing baseline:** water-free **Direct compact** profile (16B scratch, hash prefix
`a0d0a9086…`) remains the shipped selection path; numeric scratch proof is in
`docs/direct-compact-scratch-2026-10-25.md`. Do not treat that hash as a rejected
activation candidate.

**Rejected for activation** (compiler-focused experiments only):

1. **Headlamp / line** Direct split (paired isolated prepare passes).
2. Shared **1/3 visibility-loop** / probe-loop split (hash prefix `6eba6554…`).

This record closes the **cold-compile / startup** narrative only. Compilation or Naga
checks alone do not enable either rejected experiment.

QA measurement tooling pinned at commit `33836f63e` (immutable reference for this report).

**Gates remain open:** no matched cold-cache acceptance, ordinary Rocket/Earth startup FPS,
steady canonical rendering, or final published bundle revision.

## Browser: Published Rocket (preview → canonical)

Observed on the **live public** Rocket build during progressive relief (preview → canonical
Direct lighting). **Internal** framebuffer **1097×570**; **display** resolution **2195×1140**
(device pixel ratio). Run did **not** reach a fully warm steady finish.

| Signal | Measured |
| --- | ---: |
| Direct Lighting (terminal prepare) | **77.034 s** |
| `requestAnimationFrame` timestamp delta (median) | **~1004 ms** |
| GPU pass time (rolling preview window) | **42–66 ms** |

Interpretation: **~1 Hz RAF pacing** during long foreground shader work is **not** steady-state
GPU saturation. HUD GPU milliseconds can look healthy while the host still waits on Direct
Lighting. Compare with `docs/agent-status.md` (2026-11-19 sample: RAF ~1004 ms vs GPU
~11.67 ms during a different Direct wait).

Historical scratch A/B (~3 ms Direct GPU in a fixed Lab view) must not be mixed into this
Rocket startup narrative (`docs/direct-compact-scratch-2026-10-25.md`).

## Lab (Air host, scheduling only)

Same qualitative **~1005 ms** RAF timestamp spacing; independent timer **lateness median
~10.45 ms** (not a Direct-compile measurement). Scheduling evidence only; not Rocket
acceptance.

## Lab Scheduling Control (no engine)

Plain page control over **25 s** (no WebGPU, no Air scripts): **435** `requestAnimationFrame`
callbacks; RAF timestamp step median **~10 ms**, p95 **~1006 ms**; separate timer **lateness
median ~5.1 ms**.

This control **does not** diagnose CSS throttle mechanics, `requestAnimationFrame` policy, or
native foreground behavior. It only shows ~1 s pacing can appear without GPU work—not a
substitute for Rocket acceptance.

## Local Rocket Preview (regional build)

Trusted local preview (**regional-v1** bundle class; not final public hash or user-specific FPS):

| Signal | Value |
| --- | ---: |
| RAF / frame cadence | **1002.55 ms** |
| Timer lateness | **8 ms** |
| GPU (preview phase) | **52 ms** |

Same qualitative split: millisecond GPU samples vs second-scale scheduling. **8 ms** is timer
lateness, not simulation step.

## Native Direct Prepare (tool harness)

Representative **generic** Direct **prepare** timings from the tool matrix (**not** a
world-dry Rocket browser match; **not** in-game FPS or Metal acceptance):

| Backend | Direct prepare | Local | Solar |
| --- | ---: | ---: | ---: |
| Vulkan | 13675.5 ms | 8352 ms | 6979 ms |
| D3D12 FXC | Prepare **X3511** failure (not a duration) | — | — |
| D3D12 DXC (explicit, 5 stages PASS) | 11356 ms | 8090 ms | 6695 ms |

Compilation success or Naga validation does **not** establish platform runtime quality.

## Isolated Split Experiments (CPU stop rule)

Tool runs stopped by **≥300 s CPU** accounting rule (not wall-clock alone). Dawn D3D12
baseline hit the cap:

| Candidate | Outcome |
| --- | --- |
| Headlamp / line Direct split | Headlamp path **49836 ms** across passes; **line** hit the same CPU stop |
| 1/3 visibility loop (`6eba6554…`) | Same **≥300 s CPU** stop; not activation-ready |

## Test-Only Qualification

**22** WGSL modules through explicit Naga plus focused **Node** test coverage (`*.test.mjs`):
split between general Direct **fixture** modules and **5** candidate sample-loop modules.
**PASS** for parser/type reachability on exercised fixtures only—**no** numeric GPU parity,
full-scene pixel equivalence, ordinary Rocket image gates, or browser/native parity.

## Open Gates

- Ordinary Rocket / Earth **startup FPS** and steady canonical rendering after cold cache.
- User-specific hardware and **final** published bundle revision (regional-v1 preview excluded).
- Native Metal / shipped Windows package acceptance; MetalFX not claimed.
- Re-attempt visibility-loop or headlamp/line split only with matched compiler **and** runtime
  evidence, not source-size or scratch-byte wins alone.

## Related Implementation (unchanged)

Water-free compact selection and 16B ABI: `shaders/webgpu/ray-direct-transport-builder.js`,
`shaders/webgpu/ray-pass-manifest.js`, `tests/direct-compact.test.mjs`. Serial Pro admission:
`docs/pro-compile-admission-and-water-2026-10-25.md`. Prior numeric GPU scratch proof:
`docs/direct-compact-scratch-2026-10-25.md`.