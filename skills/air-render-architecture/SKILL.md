---
name: air-render-architecture
description: "Design or change RHI, GPU resource contracts, render passes, and native Vulkan/Metal portability in the Eye-Studio/air engine. Use for backend parity, bindings, buffer layouts, frame targets, and render architecture changes."
---

# Air Render Architecture

Native Orbit attribution: docs/native-orbit-gpu-profile-2026-10-16.md. Actual
640x360 GPU72.47ms, glass54.66ms: performance FAIL. Opt-in first-tile stage
probe keeps scratch/binding/depth contracts and records the rest separately;
never extrapolate a first tile to whole-family stage totals. PNG/direct record
hashes match but HDR differs slightly; numeric preservation is not proven.

Native progressive startup: docs/native-progressive-startup-2026-10-16.md.
Ordinary gameplay publishes complete base/optional families; diagnostics wait
for the full graph. Pending families copy HDR attachments without changing
settings; partial failure stays visible and retries only on explicit entry.
Target layouts share compiler descriptors, not pipeline handles. Exact Vulkan/
DX12 copy negatives and182 native tests pass. Actual Orbit renders but shows
about5FPS; no cold partial-frame improvement was observed. All22 still compile;
scene demand/cancellation and per-owner performance remain open. Never turn
pending entries green or restart a live compiler merely on observation timeout.

Native shared medium ABI: docs/native-medium-bindings-2026-10-15.md. Bindings
16/17 need native entries and zero128B disabled headers even when scene lacks
water/terrain. Actual production-layout Vulkan/DX12 poison/restore readbacks
pass; Cargo parsing missed prior missing binding. Not active-domain parity.

Optional indirect/HDR ownership: docs/indirect-demand-2026-10-15.md routes
selected13016495. Match packed-f32 shader gates, isolate optional jobs/failures
and drain both. Only adjacent inactive inverse copies cancel. Fixed Ray Lab
Off/On/Off/full pixels match; positive Path/native/M4/FPS gates remain separate.

Glossy on-demand/copy: docs/glossy-demand-2026-10-15.md. Separate base/optional
jobs, per-view RGBA transfer and both teardown fences. Failed compiler entries
are evicted, host errors latch until explicit retry (no per-frame resubmits).
Actual Off/On/Off + forced-full images pass; native/M4/FPS gates remain open.

Transport binding dedup: docs/transport-bind-state-2026-10-15.md. Cache only
within one pass/encode; verify shared lower layout identity and object+offset
group2 keys. Mutation controls/same-encoder resize/recovery preserve dispatch
semantics; actual fixed Lab pixels match. Command reduction is NOT FPS proof.

World-free shader specialization: docs/world-shader-capability-2026-10-15.md.
Selected implementation specializes radius0 through an immutable capability;
all stages share it, topology guards precede frame work. Actual A/B/A2 image
equality and much faster compilation, NOT faster warm frames/native parity.
Never silently prune world geometry from Earth/orbit/Lake or surface water.

Current refit adaptation: docs/character-refit-current-port-2026-10-15.md.
Drain sibling initialization failures and started Pro compilers, fence refit/
admission before borrowed buffers. Overflow must retain display AND history.
Final-host ordinary Lab is live; no default/native/M4 or100Hz claim.

Lifecycle/profile checkpoint: docs/graphics-lifecycle-profile-2026-10-15.md.
Selected branch6c125ce adds opt-in measured BVH/ray-mesh packet subsets. Ordinary
scene picks navigate and destroy GPU; lazy persistent ownership is not yet
implemented. Preserve full silhouette, scene cancellation and zero-GPU menu.

First scene-demand source candidate: `docs/scene-primary-transmission-2026-10-15.md`.
Opaque-only host can omit primary glass while retaining specular/glossy and
their buffer dataflow; defaults remain conservative. Later topology requiring
ring/water must recreate the owner. Browser-only/unpublished; mock/source review
does not prove image parity, shader compile savings or FPS.

Scene-driven simplification and next release requirements:
`docs/scene-driven-render-contract.md`. Five presets must also compose into
one streamed world; screen-space LOD/HLOD and simulation relevance are separate.
Landing/menu delivery is independent of the renderer rewrite. This is a target
contract, not completed implementation or an accepted performance result.

Complete profiler: `docs/line-gpu-and-pass-capacity-2026-10-14.md`.
Selected diagnostic gpuPassCapacity1..2047 reduces async sample ring to keep
one queryset<=4096; busy timing drops samples, not rendering. Default96/no
timing unchanged. Actual1092/2047 scopes+slot reuse PASS; actual nonzero slot
alignment/busy-drop mock-only. Full b57 game145mandatory now finished, no queue.

Stage private state: `docs/stage-private-state-and-line-queries-2026-10-14.md`.
Selected staged finalization removes only unattributed, uninitialized private
globals with no identifier use after function pruning; keep all initializer,
attribute/type and shadowed-name references conservatively. Diagnostic opt-out
preserves old frozen bytes. Bodies/ABI unchanged; source/Naga is not runtime
or register/compile-time savings. New disk source is not loaded b57.

Read `docs/agent-status.md` for current source tree, live browser/build and gates.
Primary native and the selected browser candidate may differ; never copy one
over the other or attribute a disk build to an already-running document.

## Current Routing

- Pro activity admission/factory ownership/actual live compiler:
  `docs/glass-activity-pro-admission-2026-10-14.md`. Existing glass opt-in only;
  final-source certification and loaded bundle differ. Preserve live queue.

- Actual activity dispatcher GPU (real batched entry + canonical compose):
  `docs/glass-activity-scheduler-gpu-2026-10-14.md`. Controlled producer/media
  scope is explicit; Pro/index admission and full-game image/FPS remain open.

- Actual generic glass activity dispatcher contract and explicit indirect body
  API: `docs/glass-tile-activity-host-2026-10-14.md`. Host mocks/source pass,
  integrated GPU/real compose/Pro admission remain OPEN. Do not infer game gain.

- Empty-glass-tile GPU activity runtime and batch-aware indirect dimensions:
  `docs/glass-tile-activity-gpu-2026-10-14.md`. Mechanism verified, Pro/dispatcher
  admission still open. Keep prepare/compose and skip complete intermediate
  chains, not individual query producers; density diagnostics need a policy.

- Surface-media closure specialization, existing Pro admission and active game
  queue: `docs/surface-media-specialization-2026-10-14.md`. No new URL flag; do not
  infer cold startup/FPS from cached controlled adapter timings or preview FPS.

- Selected reflection execution graph, bind-group pruning and GPU routing proof:
  `docs/reflection-execution-graph-2026-10-14.md`. Compiler/readiness/bindings/
  dispatcher share compute/copy operations; glass off still packs primary depth.
  This is construction-time browser graph admission, not full live/native parity.

- Current professional review and scope-completeness patch: `docs/professional-engine-review-2026-10-14.md`.
  Reflection compilation pruning already exists; extend it rather than alleging
  it is absent. Many smaller stages do not establish bounded runtime/compiler cost.

- Compact direct host/transport admission and pending actual scene: `docs/compact-query-host-admission-2026-10-14.md`.
- Prioritized cross-layer refactoring: `docs/professionalization-roadmap-2026-10-14.md`.
- GPU active-query candidate and separate indirect/storage invariant: `docs/active-query-compaction-2026-10-14.md`.
- Full batch-frame benchmark and minimal query-interface candidate: `docs/query-root-bindings-and-batch-frame-2026-10-14.md`.
- Real DEM stack reuse and diagnostic Pro batch admission: `docs/body-stack-real-dem-2026-10-14.md`.
- Batching/private-state proof and compaction prerequisites: `docs/body-query-batching-2026-10-14.md`.
- Inactive48B hit bypass host/GPU and pending frame gate: `docs/inactive-body-hit-bypass-2026-10-14.md`.
- Current professionalization and real game density: `docs/engine-professionalization-2026-10-14.md`.
- Full-frame evidence gate: `tools/check-render-performance.mjs` and its test;
  declared capture validation is not runtime capture or achieved performance.
- Architecture/performance findings: `docs/engine-render-audit-2026-10-13.md`.
- Engine/game/world/audio ownership: `docs/engine-layer-contract.md`.
- Glass shared sky and its failed frame budget: `docs/glass-shared-sky-2026-10-14.md`.
- One-shot request density and sparse-work prerequisites: `docs/body-query-density-2026-10-14.md`.
- Contiguous48B queries and measured3.2% fixed-pose result: `docs/body-linear-query-2026-10-14.md`.
- Feature-off producers/resources: `docs/reflection-feature-plan-2026-10-13.md`.
- Browser lifetime/cache/checklist: `docs/browser-scene-lifetime-2026-10-13.md`,
  `docs/pro-device-cache-2026-10-13.md`, `docs/shader-checklist-and-cache-2026-10-13.md`.
- Native query/layout contracts: `docs/surface-media-native-contract-2026-10-13.md`,
  `docs/native-transport-metadata-2026-10-13.md`.

The full pre-refactor knowledge is retained in
`references/history-2026-10-14.md`. Search it for a specific prior investigation
or contract, not as a routine startup read. Dated pending/status/stride claims
there are historical and must be rechecked against current implementation.
Do not prepend chronological progress logs to this entrypoint; update focused
references and the short current handoff instead.

## Implementation Ports

- `rhi.js`, `rhi/webgpu.js`, `rhi/webgpu-frame-targets.js`: backend, submission/targets.
- `rhi/webgpu-uniforms.js`, `shaders/webgpu/ray-header.js`: browser/WGSL ABI.
- `shaders/webgpu/ray-pass-manifest.js`: shared pass composition and metadata.
- `native/src/gfx/renderer.rs`, `native/src/gfx/pipelines.rs`: native execution.
- `native/src/gfx/uniforms.rs`, `native/src/constants.rs`: native ABI mirror.
- `native/tools/assemble-shaders.mjs`, `native/build.rs`: generated source/validation.
- `engine/game/frame-packet.js`: game-to-render boundary.

## Working Contracts

1. Identify the active caller/frontend and requested/compiled/active feature
   states. Assembly, Naga, driver compilation, numerical parity, scene image,
   warm frame budget and public revision are distinct gates.
2. Before changing resources, list producers/consumers, formats, units, range,
   coordinates, peak lifetimes and neutral/copy bypasses. Propagate ABI through
   JS/WGSL/Rust, bindings, allocations and generated metadata together.
3. Keep gameplay/DOM outside GPU ownership. Use typed frame data and explicit
   capabilities; backend resources remain local, shared methods/scenes do not.
4. Derive compilation/checklist/dispatch from the shared graph. Feature-off must
   remove unnecessary compilation/allocation/dispatch while preserving current
   HDR/depth/history producers. A uniform branch alone is not feature isolation.
5. Keep immutable scene/uniform/view snapshots across stages; finish a tile
   before scratch reuse. Multiple queue.writeBuffer calls before one submit do
   not snapshot a uniform allocation: use aligned offsets or independent buffers.
6. Bound coupled record/max-lane jobs and separate descriptor buffers against
   actual device limits and aggregate budgets. Smaller closures/tiles can make
   runtime worse; measure the full ready scene, never infer FPS from file size.
7. Preserve lane-owned writes; aggregate loads/stores must not overlap another
   lane's fields. Preserve finite/unknown query ordering and certified caches.
8. State handedness, Y/UV origin, depth range and camera-relative origin. Raw
   orbital-meter distances do not fit half-floats; choose shared depth encoding.
   Float32 absolute planet coordinates do not retain centimeter detail.
9. Root48B query uses full scene0 + empty1/2 + jobs3; sky prepare/collect use
   uniform0 + records2/jobs3. Do not substitute the adapter layout for the root.
   Density is active requests, not hits, one diagnostic frame excluded from FPS.
10. Planet terrain uses f64 CPU world/render-origin transforms, not absolute f32
    GPU meters. Recheck `docs/world-precision.md` and the geography skill before
    changing terrain headers, residency, height caches or disable transitions.

## Native And Acceptance

Read `docs/pro-compile-isolation.md` and `docs/native-compile-watchdog.md` for
bounded native compiler diagnostics. A limit-stopped or isolated pass is not
full-set/scene acceptance. Preserve exact cache keys/layouts and distinguish
module/backend costs. Check pinned wgpu/API versions before interop changes.

Vulkan/Metal are backends; MetalFX is an optional reconstruction integration,
not automatic with Metal. Require shared color/depth/motion/jitter/exposure/
history-reset contracts before an upscaler. Do not advertise hardware ray
tracing, WebGL or native parity without an implemented verified path.

For graphics edits use `skills/air-render-validation/SKILL.md` and applicable
precision/character/transport references. Record reproducible source, settings,
actual adapter/target dimensions, console, image and frame times; mark missing
runtime/platform evidence explicitly. Restore personal copies only with the
project installer after updating canonical sources.
