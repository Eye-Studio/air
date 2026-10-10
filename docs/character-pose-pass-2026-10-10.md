# Character GPU Pose Pass (Browser RHI Owner)

Optional reusable WebGPU pose producer: skinning then support on one encoder.
Not gameplay-wired. No default enable, FPS, MetalFX, or PRESENTED-history claim.

## Ownership

| Piece | Path |
| --- | --- |
| RHI factory | `rhi/character-pose-pass.mjs` `createCharacterPosePass` |
| Focused mocks | `tests/character-pose-pass.test.mjs` |
| Skin packet/WGSL | `engine/character/gpu-skinning-packet.mjs`, `shaders/compute/character-skinning.wgsl` |
| Support packet/WGSL | `engine/character/gpu-support-packet.mjs`, `shaders/compute/character-support.wgsl` |

## API

Latest actual browser dispatch and full authored-mesh evidence:
`docs/character-pose-browser-2026-10-11.md`. Producer only, not game acceptance.

`createCharacterPosePass(device, { skinningSource, supportSource, maxSlots=3, maxStaticPackets=8 })`
async-compiles modules, reads compiler messages, creates three pipelines via
`createComputePipelineAsync` under a validation scope. Mocks are not compile proof.

`encode(encoder, { staticPacket, framePacket, supportPacket })` requires owned
packets, matching capacities, equal frame/support revisions, skin+support
arithmetic preflight, and adapter limits. Uploads immutable static once per owned
static packet; writes bones + 160B frame uniform + 128B support uniform every
encode (array snapshots). Records three compute passes:
`characterSkin` → `characterSupportPartial` → `characterSupportFinalize`.
Support binding0 is the same pose buffer written at skin binding3; support1 may
bind the bone buffer unused. No CPU pose upload, `mapAsync`, or `queue.submit`.

Publication: `poseBuffer` (32B/vertex), `supportBuffer` ((groupCount+6)*16B),
both `STORAGE|COPY_SRC|COPY_DST`; `modelByteOffset=groupCount*16`,
`headlampByteOffset=model+64`, `statusByteOffset=model+92`, `revision`, `poseEpoch`, `counts`.
Private epochs1..16777215 overwrite upload snapshots, not caller packets.
The owner seeds final epoch/status1 with an8B write before all three passes.
Position.w is epoch metadata, not affine w. Exhaustion requires pass recreation
and explicit consumer-history reset; epoch wrapping is forbidden.

## Lifetime

Bounded reusable slots (`maxSlots`). Encode acquires a free slot; a held
publication is never overwritten. `afterSubmit(encoder)` marks the slot submitted;
`release(publication)` only then (host vows no further consumers) frees the slot.
`abort(encoder)` invalidates an unpublished slot; caller MUST discard the encoder
and never submit it later. Rejects double encode, reentry,
wrong encoder, stale/double release, and disposed/lost use. `dispose` waits
`onSubmittedWorkDone` then destroys owned buffers; rejects encoded-unsubmitted
frames until abort/afterSubmit. Device loss invalidates the lifecycle without
retry. Slot pin/release is not GPU admission or history: callers must read the
GPU final epoch/status before publishing PRESENTED history.

Peak slot capacities are retained. Replacement buffers use the bounded retirement
owner in `rhi/gpu-buffer-retirement.mjs`, releasing queued references behind a
prefix fence. `retireStatic(packet)` evicts a cached asset only with no unsubmitted
encoder; existing submitted pose publications remain pinned. `resourceState`
reports live/owned/pending/failure counts. Disposal is retryable after unknown
fence rejection; actual device loss permits release. See
`docs/gpu-buffer-retirement-2026-10-10.md` for caller lifetime obligations.
Static residency is explicitly capped before encoder claim; GC is NOT eviction.
Keep asset packets stable, use `retireStatic` on unload. Replacement allocation is
atomic with respect to slot fields. Any post-claim encode failure fails closed;
discard its encoder and dispose/recreate, never submit or recover that encoder.

## Validation

```text
node --test tests/character-pose-pass.test.mjs
```

Mocks cover binding identity/order, static-once/frame-always uploads, cross-frame
independent slots/retained prior pose, capacity/arithmetic/limits rejection,
abort/submit/release/dispose/loss, and no mapAsync/submit. Host/Naga only;
Selected owner15 mock tests cover private epoch/failure initialization, static
eviction and fenced slot growth in addition to the original lifecycle cases.
Actual Vulkan shared-kernel chain passes including stale-epoch rejection, as
recorded in `docs/character-pose-chain-2026-10-10.md`. Actual browser JS-owner
dispatch/full authored poses now PASS per the newer browser checkpoint; game
wiring, complete consumers and M4/FPS remain OPEN.
