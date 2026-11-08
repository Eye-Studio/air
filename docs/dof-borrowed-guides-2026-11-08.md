# Borrowed Optical Guide History

## Change And Ownership

The optional live optical graph already owns two F32 central-guide and two F16
normal textures. The temporal owner previously allocated and copied another
identical pair of each. `guideHistory:'borrowed'` now removes those duplicates.

- `rhi/webgpu-optical-temporal-owner.mjs` retains the original `owned` default
  and its exact shader source. Borrowed mode owns only two mean textures, two
  reactive textures and display:48B/pixel, versus96B/pixel. Uniforms unchanged.
- `shaders/webgpu/optical-temporal-borrowed-guides.mjs` removes ONLY two output
  declarations, their dimension checks and their stores from the canonical
  shader. All accumulation and rejection arithmetic remains byte-identical.
- Borrowed `inputs.previousGuide/previousNormal` must be distinct, same-view
  F32/F16 textures. On compatible frames they must equal the last SUBMITTED
  current references. Caller owns immutable snapshots and queue ordering.
- Graph and temporal references flip only after submission; discard/cuts clear
  history. Two pairs suffice even for three queued frames on the same queue.
  Borrowed textures are never destroyed by the temporal owner. Graph disposal
  waits for queued readers before releasing them.
- Invalid samples still write zero mean/count and rejected reactive history.
  Previous-reactive rejection happens before guide reads, so omitting the old
  sanitized guide copies does not admit invalid history.

`rhi/webgpu-optical-camera-graph.mjs` selects borrowed mode; its pure planner
now admits180B/pixel, down from228. No half-float depth/mean downgrade, implicit
resolution change, sample-count reduction or substituted render algorithm.

## Actual Verification

Guarded D3D12 run `optical-borrowed-guides-20261108` executed74fresh frames with
the same94800-triangle actor, poses, spheres, camera and optics as the prior
integration. All105captured sample/guide/normal/motion/mask/mean/display targets
are BYTE-EXACT to the prior run. All74fresh sample hashes also match. No GPU
errors. Independent F64 mean maximum remains0.000004041762579731767.

Nominal budget drops7,628,576 ->7,333,664 bytes at96x64:294,912 bytes saved,
exactly48B/pixel. At1920x1080 this payload reduction is99,532,800 bytes
(94.92MiB); that is arithmetic storage accounting, not measured driver VRAM.
All retained owned resources reach0 after disposal.

Tiny-view GPU median4.390912ms/p955.963776ms over66post-startup samples is
recorded but NOT an A/B/A speedup, whole-frame performance or game FPS claim.

The default owned path was separately requalified on actual GPU:64retained HDR
frames, three in-flight slots and six epoch/gap cuts. ALL19non-report artifacts
match the earlier accepted owned-owner capture byte-for-byte. Disposal0; no
GPU errors. This protects existing consumers, not native runtime parity.

The borrowed shared WGSL also passes the existing local Naga validator through
stdin. This is native compiler validation, NOT native dispatch or an export
catalog/startup change.

Archive tests and focused owner/graph tests enforce formats, ownership,
submitted references, memory limits, three in-flight slots and failure cleanup.
Full Node suite:4896pass/38skip/0fail, exit0. Pass assembly succeeds. The new
shared borrowed kernel passes Naga; full native runtime parity is not claimed.
Production web build succeeds (156.6s, prepared data reused). Offline Cargo
check succeeds with existing warnings. Neither check executes the optional
graph inside the ordinary browser/native game.
Historical source receipts remain immutable. Only four explicitly listed JS
revisions advance through `tests/helpers/optical-source-requalification.mjs`,
which pins them to the new GPU-requalified source snapshot. No generic source
drift exemption and no weakening of historical artifact hashes.

## Evidence Storage And Limits

`docs/evidence/optical-borrowed-guides-20261108` authenticates172GPUartifacts and
49sources.169unchanged artifacts reference the prior sibling archive by exact
hash instead of duplicating another25MiB. Only three GPU artifacts are new
(111165stored bytes). The owned requalification similarly references19old
artifacts and adds only its4981-byte report plus revised source snapshots.
`tools/pack-aperture-frame-evidence.mjs` validates shared stored bytes before
referencing them; shared archives must be siblings and have the same mode.

Reproduction: run `tools/optical-live-graph-gpu.mjs` with absolute Dawn-module,
fresh output and baseline archive paths; then the offline readback verifier.
Run `tools/optical-temporal-owner-gpu.mjs` separately for default compatibility.
GPU jobs must remain serialized and resource-capped.

This is a memory/copy-work reduction with unchanged images, NOT a finished
bokeh repair. Ordinary browser wiring, full-scene visibility/lighting changes,
moving image quality, representative frame cost, native/XR and deployment gates
remain open. No runtime/default setting or public revision changed.

## Next Cost Decision

Do not infer shipping viability from the tiny fixture. At960x544 the present
64x64 tile schedule invokes sampled transport135times, with16stages each when
both reflection roles are enabled, before guides/reconstruction. Measure this
representative extent and the actual whole-view work before ordinary wiring.

Primary references checked2026-11-08:

- [AMD FidelityFX DoF](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/depth-of-field/)
  documents half-resolution processing, CoC tile classification and mip-based
  ring merging. Its single-depth post-process cannot represent translucency or
  volumetrics; hidden-background hole filling is approximate.
- [Hybrid DoF, SIGGRAPH2020 poster](https://arxiv.org/abs/2210.04981) combines
  rays with image filtering and spatiotemporal reconstruction for partial
  occlusion at defocused foreground edges. Its hardware-RT performance claims
  do not establish a budget for our WebGPU compute BVH.

Inference for this engine: compare the current whole-view ray cost against
targeted hidden-visibility recovery added to the existing near/far reconstruction.
Do not substitute a pure pinhole-image blur, omit transparent transport, raise
whole-scene sample counts or call the existing unaccepted split candidate fixed.
