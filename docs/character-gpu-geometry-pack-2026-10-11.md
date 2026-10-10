# Optional GPU Character Geometry Pack Core

Optional packer that converts GPU posed vertices into legacy raster48B and
refit20N payloads. Actual diagnostic browser skin/support/geometry chain verified;
not gameplay-enabled. No actual raster draw/BVH consumer swap or FPS claim.

## Ownership

| Piece | Path |
| --- | --- |
| Shared WGSL | `shaders/compute/character-geometry-pack.wgsl` |
| Packer | `engine/character/gpu-geometry-packet.mjs` |
| Focused host tests | `tests/character-gpu-geometry-packet.test.mjs` |
| Pose input | skinning posed `{position,normal}` stride32 (`position.w` epoch, `normal.w` 0) |
| Support input | finalize suffix after `supportGroupCount` partials |
| CPU raster oracle | `rhi/character-pass.js` `interleaveFrame` stride48 |
| CPU refit oracle | `rhi/character-shadow-refit-pass.mjs` `packPose` (XYZ then UV) |

## ABI

Bindings (group 0):
0. read storage current posed vertices
1. read storage previous posed vertices
2. read storage `array<vec4u>` metadata per full source vertex
3. read storage support `array<vec4f>`
4. uniform 32B (8×u32)
5. read_write raster `array<f32>`
6. read_write refit `array<f32>`
7. read_write admission `array<atomic<u32>>` (4 words)
8. read storage previous support `array<vec4f>` (checked when motionValid1)

Uniform words: `fullCount`, `compactCount`, `sourceCapacity`, `supportGroupCount`,
`currentEpoch`, `previousEpoch`, `motionValid` 0|1, `reserved0`.

Metadata `vec4u`: `x` = compact remap when index `< compactCount` (duplicates
allowed), `yz` = bitcast full-source UV, `w` = 0. `compactCount` is 1..`fullCount`.

Outputs (never actor-model transformed):
- Raster48B/compact: pos3, normal3, uv2, previousPos3, pad0
- Refit20N/full: full XYZ block then full UV block

Support marker: base=`supportGroupCount`; final six vec4; details=`base+5` with
`z` = current epoch as f32 and `w` status 0. Model columns must stay affine/finite.

## Admission

Host MUST seed admission `[currentEpoch, 1, 0, 0]` before pack dispatch.
Entrypoints: `characterGeometryPack` then `characterGeometryFinalize`, workgroup 64.
Pack dispatches over `max(fullCount,compactCount)`: writes refit for all full
vertices and raster for compact remaps; `atomicAdd` processed (word3) exactly once
per active invocation; `atomicOr` invalid (word2) on failures.
Finalize publishes status word1=`0` only when epoch matches, seeded status exactly1,
processed=`fullCount`, and invalid=`0`; otherwise word1=`1`. Omitted pack
(processed=0) must fail. Never silently accept partial or homogeneous-w epoch misuse.

When `motionValid=0`, previous pose is not read; previousPos = current pos.
Binding1 still needs a valid GPU buffer (current buffer can be bound there).
Failure can leave partial payload writes: consumers MUST check admission status,
not trust nonzero vertex contents. This is not PRESENTED history admission.

## Validation

```text
node --test tests/character-gpu-geometry-packet.test.mjs
```

Host tests cover ABI offsets, ownership/alias safety, malformed/overflow/motion/
epoch refusals, and independent CPU offset oracles. Those tests do not compile WGSL.
Actual browser execution and exact open gates:
`docs/character-geometry-browser-2026-10-11.md`.
Latest ABI/raster owner evidence: docs/character-geometry-raster-2026-10-11.md.
Previous model epoch/status/finite-affine validation now requires EIGHT storage
bindings; current output uniform32B and raster/refit payload ABIs are unchanged.
