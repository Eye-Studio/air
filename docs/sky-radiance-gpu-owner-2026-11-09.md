# Actual GPU Sky Field Owner

## Implementation

`rhi/webgpu-sky-radiance-field.mjs` connects the exact dependency/lifetime state
to real WebGPU textures, buffers, pipeline preparation and submission adapters.
No application scene enables it yet. Shared WGSL stage generation lives in
`shaders/webgpu/diffuse-sky-field.mjs:createDiffuseSkyFieldBakeWGSL`; its
qualified bake source and existing numerical helper remain byte-identical.

The bake uses an anchor-relative frame: host F64 body-centre minus world anchor
and radial altitude are computed before F32 conversion. It owns immutable512B
frame,64B basis/configuration and512B disabled-terrain buffers per bake. Its
minimal group0 layout contains only bindings0/16, not the whole scene layout.
Group1 bindings12/13 are RGBA32F write texture and64B uniform. All temporary
buffers survive queue completion and are then destroyed; no ready texture is
published before submit/completion succeeds.

Pipeline creation is lazy and shared within the owner. Feature OFF before
preparation allocates nothing; failed compilation retries only explicitly.
The injected compiler/submission callbacks own validation and completion using
the frontend's central policy. The adapter does not overlap independent private
asynchronous WebGPU error-scope stacks. A final queue fence also guards cleanup.
Caller leases must be released after submitted consumers complete.

This component requires the spherical-world/point-sky canonical profile without
global relief. Its terrain packet is disabled deliberately: the table stores
unoccluded atmospheric radiance, not local terrain/actor visibility. It cannot
be substituted for the consumer's actual scene occlusion query. Source revision
must agree with the descriptor, and overflowing F32 packets fail before GPU work.

## Executed Dynamic Sequence

`tools/earth-house-sky-gpu.mjs` owner mode ran actual shared adapter/pipelines
on D3D12 under6GiB/120s/4GiB-free/256MiB-output limits. Owned child15884 exited0
in3.14s. This wall time is not frame time. No shader, validation or uncaptured
GPU errors were recorded.

The actual sequence was:

1. Prepare and read daytime field A from the real Earth-house floor anchor.
2. Change Sun intensity36 to18: a new field B has exactly half of A's RGB.
3. Move the physical anchor1000m upward: field C changes, with altitude preserved
   independently in its packet. This proves invalidation, not a1km reuse bound.
4. Disable atmosphere: no field is admitted. Existing A/B/C consumer leases keep
   three resources alive until release, filling the configured cap.
5. Release after readback completion: all three retire. Re-enable A: returned
   field bytes exactly match the first A, then all3072 authored sky queries run.
6. Complete consumers and dispose: four textures allocated/four retired, zero
   live/pending resources and no cleanup errors.

The owner-backed field retains unchanged box/sphere visibility and below.66%
selected receiver mean RGB error against the preceding dense reference. Dense
reference bytes remain identical to the original authored-house receipt.
This does not certify each direction, arbitrary spatial reuse or wider scenes.

Evidence: `docs/evidence/sky-radiance-owner-20261109/`; exact report SHA256:
1aa488c85695f1f1344364eb9ac14584324914087cdeefd87f760594bc954e8e.
Retained owner-bake WGSL is the actually compiled stage. GPU inputs, source
snapshots, A/B/C/return tables, consumer results and disposal counters are pinned.
The empty timing marker for owner bake is explicitly null, not a bake benchmark.

## Verification And Limits

Seven adapter tests cover F64 packing, absent-feature zero allocation, immutable
buffers, lazy reuse, pending/aborted submissions, compiler/revision/queue failures
and cleanup. Four evidence tests independently authenticate stage generation,
dynamic binary controls, packet fields and selected receiver energy/visibility.
The shared stage factory has four additional canonical/ABI/fail-closed tests.
Independent worker review found no serious packing/lifetime/fence issue under
the stated adapter contracts. CPU mocks are not GPU acceptance; the real sequence
above provides that narrower component evidence separately.
Final full Node suite:5417 passed/38 skipped/0 failed in115.76s. No Cargo or
ordinary-browser run is implied; this change adds no active native/game pass.

No ordinary browser image, native backend execution, production graph activation,
native/browser parity, scene frame cost, night/terminator or general-domain
fallback acceptance is claimed. Other than the component's spherical atmosphere
dependencies, real DEM/body/astronaut geometric visibility remains outside the
cache. Narrow-aperture variance and.32 energy policy are separate open issues.

Next is an explicit graph/consumer bridge with canonical fallback when absent,
unprepared or outside the qualified query domain, followed by full authored
Earth image/frame-cost validation. Do not turn this isolated owner into a new
default merely because GPU resource creation and selected controls pass.
