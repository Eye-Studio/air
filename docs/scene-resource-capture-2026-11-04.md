# Production Resource Capture Capability

## Implemented Source Path

The existing WebGPU constructors now take explicit `captureReadback:false` by
default. No app query option, automatic capture or shader math change was added.
`createWebGPURHI` validates and forwards it to scene buffers, textures and frame
targets; only the three selected-view uniform buffers gain COPY_SRC when true.

- `rhi/webgpu-scene-buffers.js`: every scene allocation and transactional relief
  replacement preserves the opt-in COPY_SRC capability. `getCaptureResources()`
  returns fresh group0 buffer records for1/6/7/12/16/17/18 with actual full GPU
  sizes and current handles. Commit/rollback select the real published buffer;
  disposed/disabled owners reject. No incomplete CPU mirror is substituted for
  the GPU refit tail, terrain packing or relief frame updates.
- `rhi/webgpu-textures.js`: COPY_SRC reaches bitmap textures, placeholders, Lab
  mip chains and terrain imagery. Accessor exposes group0 texture3/4/5/8/9/10/11/
  13/14/15, exact underlying handles and original default full-view descriptors.
  The retained frozen descriptor is the exact sampler creation input (omitted
  fields remain WebGPU defaults), not an invented normalized sampler. All mips
  remain owned/readable, not reconstructed from original source bitmaps.
- `rhi/webgpu-frame-targets.js`: only hit1/hit2/hit3/litColor need new COPY_SRC in
  the opt-in branch; hit0/fxScratch/fxTemp already had it. Group1 resources0/1/2/3/
  4/8/9 are exposed after allocation and follow resize identity. Disabled,
  uninitialized or retired targets reject; capture does not keep destroyed old
  views valid.
- `rhi/webgpu.js::getCaptureBindings(viewSlot)`: returns the requested slot's exact
  496-byte GPU uniform buffer plus these owner records, sampler and target
  generation. Invalid slots/disabled/disposed reject. This is binding inspection,
  NOT authentication of a submitted frame or a selected shader-bank certificate.

## Verification

One bounded independent Codex worker implemented only scene buffers and six mock
tests. Coordinator integrated/reviewed it and implemented the remaining owners.
Sixteen focused tests pass: default usages unchanged, explicit-only flags,
candidate commit/rollback/disposal, texture handles/default views/sampler/mips,
frame resize/disposal, early invalid-type rejection, selected uniform-slot
identity and RHI forwarding. RHI constructor tests deliberately stop at a mocked
later pipeline failure; they do not prove a complete ordinary scene rendered.

`tests/scene-resource-capture.html` and its runner exercise real existing owner
factories on Ampere, not a reimplementation of their buffers/textures. Tiny
authored bitmap data creates actual GPU Lab mip chains. Test records one tiny
GPU write into the end of the real character buffer before the capture, so a
prefix-only CPU clone would fail. Real relief prepare/commit/rollback/commit is
checked, then actual current bytes compared with the uploaded packet. Seven
new frame targets are copied and checked for zero initialization. A separately
created uniform buffer verifies the byte-copy path; the RHI's slot routing is
covered independently above, not claimed from this helper buffer.

Actual result:25resources/38859264 staging bytes, GPU-written tail PASS,
current relief PASS,12 generated Lab mip levels PASS, uniform words PASS, seven
frame targets PASS. Validation and console warnings/errors empty; resources and
device retired. `docs/evidence/scene-resource-capture-20261104.json` retains the
visible result. Used the existing HTTPS16564/Chrome1570324723 tab at exclusive
`/tests/scene-resource-capture-20261104-v1/?real=1`; no ordinary entrypoint changed.
Stage HTML/runner, snapshot ESM, mipmap.js, both packet scripts (water renamed
water-gpu-packet.js), and three owner scripts together under those names.
Standard npm run build (including its preparation steps) passed119.1s for the
web bundling step: app.a9a7937d32 /character.4fbd40f7bb /styles.be87a848e6.
This is an uncommitted-candidate build identity, not a published revision. No
ordinary local/public entrypoint was replaced by this worktree's dist output.
Final serialized Node suite3129total/3078PASS/51opt-in skips/0fail57815.6369ms.
Earlier3127-suite pass preceded two added RHI capability/slot tests; the final
run includes them. No native/WGSL source changed, so no Cargo/Naga runtime claim.

## Remaining Full-Pass Gate

This closes copy-capability/real-owner access, NOT full production Specular
capture, replay or performance. An explicit one-frame controller must still
bind exact selected WGSL/layout/source options, view/frame serial, pre-Specular
inputs and post-Specular fxTemp in the same encoder, capture tile parameters and
the actual tile-major schedule/depth, receive real submission/abort lifecycle,
and retain borrowed resources until safe. Then replay unchanged passes, reject
resource omissions and compare complete canonical outputs/GPU errors before
hardware profiling or accepting another optimization. No observer/callback that
could leak pending snapshots was half-wired into normal frame submission here.

No native resource contract or public/default visual/performance change is
claimed. The pending Nsight license/install decision is separate and unchanged.
