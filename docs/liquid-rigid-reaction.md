# Liquid rigid reaction (bounded GPU reduction)

Checkpoint 2026-10-05. Shared GPU owner for **frame impulses from the first
`bodyCount` posed B samples**, not floor contacts, Jolt application, pressure,
default scene, composer/fluid integration or a CPU oracle. Coordinator owns
those disjoint files and actual GPU harnesses.

## Ownership

`rhi/liquid-rigid-reaction-gpu.mjs::createLiquidRigidReactionGpu(device,
source, {capacity, bufferUsage, shaderStageCompute})` encodes
`shaders/compute/liquid-rigid-reaction.wgsl`. Capacity is Bcap, integer
`1..65536`. The owner allocates three private buffers and does not submit,
upload or read back:

- working impulse **32B** `STORAGE|COPY_DST|COPY_SRC` (two `vec4`)
- partials **`2*ceil(Bcap/64)*16`** `STORAGE|COPY_SRC`
- feedback **48B** `STORAGE|COPY_SRC` (three `vec4`)

Feedback is a persistent handle, **not a snapshot**. The caller must copy it
before the next frame and consume `frameId` once.

## Units And Body Prefix

Linear impulse is **N·s**. Version1 angular moment is **N·m·s** about fixed
solver origin0, not the moving vessel origin. Combined forces are fluid then B
(`F` then `B`); posed positions are B-only. Sample `i` uses
`positions[i]` and `forces[countF+i]`. Only the first `bodyCount` B records
are rigid glass; `[bodyCount, countB)` floor samples are excluded. Padding
`.w` is unused, never mass. No global force adjustment or clamp.

## Entries And ABI

Five host-separated entry points with **per-entry layouts**:

| Entry | Bindings | Dispatch |
| --- | --- | --- |
| `clearRigidReaction` | `[4]` | 1 group; zeros **working only** |
| `reduceRigidReactionPartials` | `[0,1,2,3,5,6,7]` | `ceil(max(1,bodyCount)/64)` active groups, 64-lane tree |
| `accumulateRigidReaction` | `[0,4,5,6,7]` | one invocation loops bounded partials |
| `validateRigidReaction` | `[4,7]` | one invocation; finite working; **root fail before publish** |
| `publishRigidReaction` | `[0,4,7,8]` | one invocation; **no root writes** |

Global bindings: `0` uniform 32B, `1` RO posed B `vec4`, `2` RO combined
forces `vec4`, `3` RO vessel 48B, `4` RW working two `vec4`, `5` RW partials
`vec4`, `6` RO `energyStatus>=16`, `7` RW atomic `rootStatus>=16`, `8` RW
feedback three `vec4`. Uniform: `control=vec4u(countF,bodyCount,countB,capacity)`,
`dt:f32`, `frameId:u32`, `reserved0`, `reserved1` (both zero).

Host APIs: `beginFrame` → `{uniforms:[]}`; `encodeAccumulate` packs dt/counts
and returns `{uniforms:[mapped32]}`; `encodeValidate` → `{uniforms:[]}`;
`encodePublish({frameStatus,frameId})` requires host **positive** `u32`
frameId; getter `feedback`. Mapped uniforms stay caller-owned until the fence.

## Failure And Fresh Feedback

Active forces require `energyStatus[0]==0`. Partial/layout/range/overflow
failures sticky-`atomicOr` `root[0]|=1` and write **safe zero** partials, never
NaN. Root failure skips candidate accumulation. `dt==0` contributes **exact
zero** and cannot clear an old root fail. `bodyCount==0` still dispatches one
reduce group. Validate flags nonfinite working **before** publication.

Publish always overwrites feedback. Accepted (`root[0]==0`) copies working
xyz with `w=0`; otherwise a **zero payload**. The last `vec4` is
`bitcast<vec4u>(frameId, accepted?1:0, 1, 0)`. Failure never retains an old
impulse. Sample xyz must be local `<=4096`; forces and vessel center finite;
product/sum overflow rejects.

Host rejects size/usage/alignment, aliases (including owned buffers), metadata
and `dt>=0` finite before recording. Pipeline/scope/allocation failures destroy
owned scratch and close the validation scope. Encode failures destroy that
uniform.

## Evidence And Open Gates

Host mock tests cover ABI/order/zero/invalid/aliases/lifetime/no-queue and
source guards. They are **not** WebGPU compilation, browser execution, native
probes, Jolt contacts or fluid-root composition. Actual composer integration,
CPU oracle and runtime fences remain coordinator-owned.
