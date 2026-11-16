# Exact-view terrain-root reuse candidate

Status: isolated contract work, OFF and not integrated into the RHI. No GPU
cache execution or frame-cost result. The name exact refers to identity/reuse
of completed results, not a proof of the physical first zero of the field.

Recurring full-frame root tails remain cost-rejected:9.568 vs8.061ms in the
retained horizon comparison. The newly completed4 rays do not overturn this.
A different candidate is bounded reuse of completed terrain-only roots for
identical camera rays and source generation. Objects, material composition,
shadows, lighting and final scene hits must not be cached by this mechanism.
Pending/invalid/overflow states must never be published as misses or sky.

## Source Dependency Audit

`engine/render/exact-terrain-root-projection.mjs` reuses the conservative
source-derived `createFrameUniformReadProjection`, with roots
`intersectGlobalReliefDistance`, `proScreenUv` and `proCameraRay`.
For the authenticated production source it selects25/124 words:
0,1,2,4,5,6,7,10,11,56,57,58,59,72,73,74,76,77,78,80,81,82,89,107,119.
The packed key component is100 bytes, preserving F32 bits including signed zero.
Selected nonfinite values and shared buffers are refused. The source-derived
projection is not an alias analysis or a resource/source-generation identity.

Two tests independently mutate all124 lanes, check the selected set and
bit-level changes, sample phase/native eye orientation, unsupported frame size,
NaN/infinity and shared buffers. Sun and time lanes are not read by these
terrain/ray roots in this source; changing illumination alone should not evict
geometry. Focus is conservatively included even for a pinhole diagnostic.

## CPU Owner Implemented

`engine/render/exact-terrain-root-cache.mjs` now implements
`prepare -> afterSubmit -> publish -> acquire`, cancellation, invalidation and
asynchronous disposal. Keys include source/bank/persistent view-slot identities,
exact source generation, viewport/eye/sample identity, physical source-frame
bits and the source-derived uniform projection. A newly allocated view object
each frame intentionally cannot hit this identity-based cache.

Only terrain-root distances plus explicit statuses are admitted. Pending,
invalid or overflow entries cannot be published. Results and keys are copied
into owned bounded typed storage; publication waits both caller validation and
submitted-fence promises, and must occur at an explicit caller frame boundary.
Stale/cancelled work cannot publish across generation changes. Disposal revokes
snapshots synchronously and waits outstanding submissions. Ten CPU-owner tests
and two actual-source projection tests passed independently.

These promises/ports do not prove real GPU execution, resource identity or
current-generation authority. Completion scans/copies O(pixel) CPU payload;
warm lookup scans/copies bounded keys, while samples read retained data without
bulk result copies. The typed-byte budget excludes JS overhead and borrowed
resources. Future GPU integration needs leased resident resources, not repeated
full-root readback/upload. No GPU/cache execution or performance claim follows.

## Warm Consumer Candidate

`shaders/webgpu/exact-terrain-root-consumer.mjs` now builds a primary-only
consumer for dry planetary source. A sampled `rgba32uint` texture carries
distance bits, explicit completed hit/miss status and two zero reserved words.
The144B metadata contains extent/viewport/epoch and25 projected frame lanes.
Source-derived bit comparisons preserve signed-zero and phase identity.
Pending/invalid entries, wrong dimensions/viewport, nonzero reserved fields,
unsupported aperture or mismatched frame reads return without primary writes.
The host must reject such a frame, not present stale targets.

The original scene/object composition and current terrain normal/material work
remain; only the terrain distance function reads the completed cached distance.
The selected warm source contains no terrain marching loop. Three tests cover
source structure, metadata and Naga validation of the actual-source consumer.
No actual GPU pipeline/image/cost result or runtime registration yet. A shader
epoch/frame match cannot prove source-resource generation: the leased owner
and its immutable source binding remain mandatory.

## Shared Key Factor

`engine/render/exact-terrain-root-key.mjs` now factors private key capture,
measurement/equality and projected-word copies out of the CPU owner. Four new
tests plus the ten existing owner tests pass; no pixel payload is part of this
key-only module. The GPU owner can therefore share key semantics without using
the CPU completion-array API.

## Cold Producer Candidate

`shaders/webgpu/exact-terrain-root-producer.mjs` builds two isolated stages from
the generic production source: canonical seed and explicit pending-only advance.
The seed clears each covered output texel, records completed hit/miss results,
and appends unfinished states to112B records. The advance uses one1024-step
chunk, verifies epoch/view/ray identity and skips completed records. It updates
the32B initialized/completed/pending/invalid/overflow/count/epoch/view ledger.
Only all-initialized/all-completed with zero pending/invalid/overflow and exact
identity can pass the CPU readiness check. Caller must clear the ledger before
seed and fence/read it after submission; validation is not GPU authenticity.

Three tests cover stage structure, ledger refusal and Naga on both actual-source
stages. The WGSL dependency selector now recognizes the standard `atomicSub`
builtin; all existing Pro passes still assemble. This is not pipeline execution
or frame-cost evidence. No ordinary frame graph imports these candidates.

## Resident Resource Owner Candidate

`rhi/exact-terrain-root-cache.mjs` now owns two `rgba32uint` slots, shared
4096-record scratch,32B readiness/staging/parameters, private cold-frame uniform
and per-slot144B metadata. At512x320 owned allocation is about5.44MiB under an
8MiB cap, excluding borrowed field data and normal renderer targets. Constructor
checks enabled device limits before allocation and rolls back partial failures.

Its explicit seed/advance callbacks receive private immutable uniform resources,
not the ordinary mutable scene uniform group. Source leases must match exact
source/generation/bank/key/frame and remain pinned until submitted work fences.
Ready results publish only at a caller frame boundary. Readers retain immutable
texture leases until their submissions fence; two leased slots cannot be
overwritten. Never-submitted encoders require explicit discard. Failed fences
quarantine resources until a recovered disposal fence or device loss.

Ten mocked-owner tests and four shared-key tests pass independently. Warm-hit
ports perform no allocation/upload/readback; cold readiness maps only32 bytes.
This is a mocked resource/lifetime result, not proof of actual source bindings,
GPU execution, image quality or cost. Callback promises cannot authenticate
physical source immutability. Ordinary RHI does not import/select this owner.

## Remaining Integration Gates

The isolated lifecycle helper now exists in
`tools/helpers/exact-terrain-cache-rhi-qa.mjs`: one private field upload,
at most four explicit cold advances, exact warm-key refusal, actual scene-group
source lease ports and submission/discard/fenced cleanup. Eight mocked tests
pass; these do not prove the caller's physical source lease claims.

The harness has an explicit `AIR_EXACT_TERRAIN_CACHE_RHI=1` mode requiring
camera residency and excluding other experiments. It captures actual primary
source/layouts, borrows actual scene binding18 through a descriptor observer,
and routes primary callbacks through the helper rather than raster seed owners.
The frozen fixture keeps source data immutable; this is not ordinary streaming.
Private QA reference changes only the root step ceiling to32768 and is called
bounded-extended, not an analytic root oracle. ABBAAB retains8 warm/16 measured
frames per cohort, then a changed-Sun reference/candidate pair. Camera/phase/
source-generation probes are CPU key checks, not actual new GPU publications.
Image equality and changed-Sun image controls must pass. Original480s owned
deadline remains. Three wiring tests and nine legacy conforming wiring tests
pass; actual full-frame execution remains a separate gate.

`rhi/exact-terrain-root-pipelines.mjs` now adapts the shared shader factories to
actual scene/primary layouts. It creates warm, seed and advance pipelines;
cold bind groups use private writer buffers and explicit dispatch dimensions.
Warm root/metadata groups are cached by object identity, while current-frame
scene/primary groups are rebound each draw. Three mocked tests verify routing,
group reuse and refusal on compiler errors. This adapter does not submit work,
authenticate source generations or publish cache results. Actual NVIDIA pipeline
creation has since passed for all3 stages: see
`docs/exact-terrain-cache-pipelines-2026-11-16.md`. No dispatch/image/cache-cost
result yet; pipeline creation is not full-renderer startup acceptance.

Use at most two16B-per-pixel root textures and a bounded4096-record pending
scratch. At512x320 this is about5.44MiB per view including controls/staging,
under an explicit8MiB candidate cap (excluding borrowed source/normal frame
targets). Cold writer runs one seed and explicit bounded pending chunks, not
an automatic loop. Only a32B readiness ledger should cross to CPU; full roots
remain GPU-resident. Overflow refuses publication, not a larger hidden budget.
Writer/reader leases retire after their exact submitted fences; discard only
applies to never-submitted encoders. An active reader texture cannot be reused
as writer storage. Source uniforms must remain immutable for the producer;
caller promises alone cannot establish that ordinary RHI bindings are pinned.

The cache key additionally requires physical relief/frame generation, shader
bank/source identity, viewport/eye/sample identity and resource ownership.
Publication must require completed submission/fence for the current generation;
cancelled/stale/pending records must be rejected. Storage must have a bounded
byte budget and correct disposal. A caller's completion port is not independent
GPU evidence. Camera/source invalidation, cold fill, warm reuse, advancing Sun,
moving-view behavior, complete-reference images and total CPU/GPU costs all
remain required. Frozen cache-hit FPS alone is not acceptance or native parity.
