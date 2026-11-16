---
name: air-render-architecture
description: "Design or change Air RHI, GPU resource contracts, render passes and Vulkan/Metal portability. Use for bindings, buffer layouts, frame targets, pipeline ownership and backend parity."
---

# Air Render Architecture

OFF terrain-root reuse contract:
../../docs/exact-terrain-root-cache-contract-2026-11-16.md. Source-derived25lane
ray/field projection excludesSun/time for capturedsource, preserves exactbits.
Resource/frame/sourcegeneration+shaderbank+viewport are separatemandatorykeys.
No RHI/GPU/cachecost acceptance; do not cache currentobjects/finalscenehits.
CPUowner `engine/render/exact-terrain-root-cache.mjs` completed10tests:
prepare/submit/fence/publish/acquire, stale/cancel/bytebudget/dispose gates.
Callerports do notproveGPU/sourceauthority. NextGPUresidentlease adapter,
not per-frame O(pixel)root readback/upload; persistentviewslot identity required.
OFF warmconsumer `shaders/webgpu/exact-terrain-root-consumer.mjs`3tests/Naga:
completedrgba32uint roottexture +144B projectedframe metadata; no marchingloop.
Invalidentry nooutput requires HOSTframe rejection; sourcegeneration still
leasedowner responsibility. No actualGPU/image/cost/native acceptance.
Sharedkey factored to `engine/render/exact-terrain-root-key.mjs`4tests;
coldproducer `shaders/webgpu/exact-terrain-root-producer.mjs`3tests/Naga.
112Bpendingrecords/32Bledger, explicitonechunk; noGPUexecution. Clearledger
beforeseed, fence+validateallcompleted beforepublish; never treatpendingassky.
OFFresidentowner `rhi/exact-terrain-root-cache.mjs`10mocktests+4keytests:
twoimmutabletextures,32Bonlyreadiness,privatecolduniform,source/readerleases,
failedfence quarantine. NoactualGPU/sourcebinding/image/cost acceptance.
Pipelineadapter `rhi/exact-terrain-root-pipelines.mjs`3mocktests; privatecold
bindings+cachedwarmrootgroups/currentframe scene/primary. No submissions or
sourcegeneration authority, no actualGPU/cacheframe-cost proof.
QA lifecyclehelper8mocks +explicitfullRHIflag3wiringtests nowexists; noordinary
registration. Boundedextended32768reference is notfirst-zerooracle. Cold<=4
advances, ABBAAB8warm16measured/Sun controls; original480sdeadline unchanged.

In personal installations, repository links resolve from this skill's canonical
`skills/air-render-architecture/` directory in the active Air checkout, not from
the personal skills directory. Local `history.md` is installed alongside it.

## Current State First

Read `../../docs/agent-status.md` and relevant current implementation before
choosing a candidate. Dated reports describe their recorded revision, not HEAD.
Follow supersession links. Search `history.md` only for a specific gap; do not
load its full chronology into every architecture task.

Browser requires WebGPU; native uses wgpu24. MetalFX is not implemented. Shared
scene/shader policy belongs above platform adapters. Browser/Naga is not native
parity. Full goal gates remain in `../../docs/platform-parity-goal.md`.

## Contracts

- `../../rhi/webgpu-pro-pipelines.js` owns bank-local compilation and transport
  resources; `../../rhi/webgpu.js` owns submission and frontend lifetime.
- Assembly/reachability is not pipeline validation, images or GPU cost. Use
  render-validation before promotion; record sources, settings and dimensions.
- Count storage buffers across all groups against ENABLED device limits, not
  adapter limits. Preserve the standard8-buffer route.
- Preserve per-view scene groups, borrowed/owned resources, immutable pipeline
  cache contracts and fences before resource destruction.
- OFF experiments need independent image/startup/frame-cost/platform acceptance.
  Do not relax a failed gate or repeat unchanged trials for a favourable tail.

## Current Decisions

- Actual combined sky/progressive/emitter browser:
  `../../docs/progressive-emitter-sky-browser-2026-11-16.md`. Producer executes
  with Direct after PREVIEW, errors0.8.805s+34.696s API waits uncontrolled;
  not coldstartup/image/cost/native acceptance. Optional reflections pending.

- Heavy Glass/source history:
  `../../docs/combined-qa-heavy-leaves-2026-11-16.md`. Missing historical Glass
  split report restored from4546cdee9: totalcompile no win/GPUworse. Do not
  duplicate it. Shadow and optical-depth roots differ in bias; not duplicates.
  Live optional compilation progressing is not a terminal compiler hang.

- Combined sky/progressive/emitter lifecycle:
  `../../docs/progressive-emitter-sky-view-2026-11-16.md`. Existing producer
  readiness gates core; same-encoder per-view16B before Direct consumer.
 42mockGPU tests, no new source/default or GPU/image/cost/native acceptance.

- Combined browser admission/boot dependency cycle:
  `../../docs/progressive-emitter-browser-2026-11-16.md`. Explicit loopback
  precision flags only. Never await core-dependent reflection warmup before
  first preview submission. Actual Chrome left preview, Direct/atmosphere execute;
  ON/images/reflection/cost remain open. Cache-warm waits are not cold results.

- Opt-in progressive/emitter integration:
  `../../docs/progressive-emitter-publication-2026-11-16.md`. Preview immutable
  three-pass view; real-frame core+complete emitter fallback publication.
  Effective OFF uniforms/lens while ON pending; abort drains.44 lifecycle tests,
  no GPU/startup/FPS/default/native acceptance. Previous cost rejection retained.

- Primary cancellation ownership: `../../docs/primary-mesh-retirement-2026-11-16.md`.
  Explicit idle detach then successful queue fence before mesh/atlas destruction.
  Failed fences retain resources; never apply to shadow/grass-borrowed nonprimary
  meshes. Source-equivalence and lifecycle tests are not GPU/FPS acceptance.

- Terrain depth attribution: `../../docs/frustum-depth-residual-2026-11-16.md`.
  All113,473archived GPU samples stay in5cm field band despite1.0738m depth gap.
  View-local source/view pin: `../../docs/terrain-view-publication-2026-11-16.md`.
  Mocks only; actualRHI binding/continuous/firstroot/image/cost remain OPEN.

- Pair-first startup remains rejected; new OFF compatible-v3 fast path:
  `../../docs/point-pair-v3-fast-path-2026-11-16.md`.432exact roots/samples each
  v3/v4, but actualRHI420s preparation deadline FAILS/DirectLighting268.755s.
  REJECT activation; no unchanged retry or raised deadline. Frame-cost unqualified.
  Manifest injection must precede Pro IIFE capture, not just renderer creation.
  The late-hook run failed its zero-change guard and cannot qualify the candidate.

- Pipeline queue export: `../../docs/pipeline-preparation-export-2026-11-16.md`.
  `renderer.preparation` is an active-bank CPU snapshot only; no GPU completion
  or compiler-CPU claim. Do not restart an existing compilation for a receipt.

- Specular external arena ALREADY exists in
  `../../shaders/webgpu/ray-specular-shadow-batch-builder.js`:384B continuation,
  180B external flags,receiver-loop. Latest result is
  `../../docs/lab-character-specular-rhi-2026-11-11.md`:48exact images but all8
  character median gates fail5%; OFF. Do not implement the arena again.
- `../../docs/rocket-specular-portable-flags-2026-11-11.md`: Query/Local omit
  guarded UNUSED water binding17 only, six scene+two transport buffers=8.
  Four canonical stages keep source/layout/cache identity. RHI integration is
  isolated, not active in ordinary frontend. Earlier9-buffer failure is history.
- `../../docs/primary-sky-view-matched-rhi-2026-11-16.md`: v3/v4 frozen matrices
  pass; browser,motion,stereo,native/default remain open. Local lighting and
  reflections still compile about100s; no unchanged frozen reruns.
- `../../docs/lighting-call-pressure-2026-11-16.md`: coarse row sharing gives
  65,440exact sampler results per v3/v4 packet but compile111.434s vs101.299s.
  REJECT. Static call counts are not compiler IR or GPU work.
- Priority is actual near-ground WORLD with terrain/photo/actor and browser
  attribution, not another unchanged fast-lab or no-character microbenchmark.

For ABI inspect `../../shaders/webgpu/ray-pass-manifest.js`, relevant transport
builder and `../feature-map.md`. For lifetime changes use owner tests and real
submission evidence. Update current references/public mechanisms in the delivery
batch; annotate stale next-step recommendations without deleting receipts.
