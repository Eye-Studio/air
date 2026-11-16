# Batched Specular Shadow Queries

Historical inline576B revision. The external-arena next step below HAS BEEN
implemented: see [portable flags](rocket-specular-portable-flags-2026-11-11.md)
and [latest character costs](lab-character-specular-rhi-2026-11-11.md).
Current shared builder uses384B+180B external flags/receiver-loop; character cost
still fails. Do not reimplement the arena from this historical recommendation.

**Still OFF: all ten median gates pass, but one P95 gate fails.**

## Implementation

Root332a2a94c adds the pure default-OFF
`shaders/webgpu/ray-specular-shadow-batch-builder.js`. Isolated renderer
`codex/specular-local-shadow-queries` commita3bb19328 wires it behind
`specularLocalShadowQueries:true, specularShadowBatch:true`; the ordinary graph
and public/LAN runtime are unchanged. Dry topology and boolean/dependent flags
are checked before admission. No new bind group or native/backend integration.

The transform consumes the source-confirmed V3 graph. It replaces repeated
query/reduce pairs with ONE query and direct f32 blocked flags. Six stages:
Prepare, Expand, Query, Local, Solar, Compose. Each query invocation owns
`queryLanes[emitter*5+sample]`. No reduction, numeric mask packing or streamed pad
counter remains. Record stride576B preserves the first384B and appends45f32lanes.
Canonical origins, phase order, sampling, arithmetic and primitive shadows are
unchanged. Exact negative eligibility predicates precede writes, including NaN
controls; final canonical consumers cannot read an excluded receiver's slots.
Absent-character analytic bypass still precedes a cached flag read.

Host dispatch depth is exactly`emitterCount*5`; count0omits Query. New optional
generic depth resolver validates a complete dense owned array, positive integer
depths within each declared stage bound, BEFORE allocation/encoder mutation.
Legacy/direct/Glass paths without it are unchanged. Query45->5->25->disabled,
separate views, tile offsets and malformed depth providers have actual-source
unit coverage. This variant explicitly prefers256px tiles:36MiB scratch versus
old28MiB, still checked against actual device limits; weaker devices may fall
back and are not qualified by this RTX result. Default32MiB-oriented tile policy
for other graph types is unchanged.

## Actual Same-Device Result

RTX3060Ti/D3D12 owner26256 terminal0/no deadline,524.5337813s. Same retained-owner
ABBAAB protocol as [V4](rocket-specular-retained-pair-2026-11-11.md), ten states,
84measured samples/variant/state. All60raw images exactly match the independent
canonical control. Same real pair field bytes and original reference views;
one physical device/two official QA factories,20cache entries/9hits/pending0.
Logical peak1,062,853,504B (NOT VRAM); all195tracked resources destroyed/0live.
No GPU errors or texture warnings. User tabs untouched.

| State | Reference Median ms | Batch Median ms | Median Ratio | P95 Ratio |
| --- | --- | --- | --- | --- |
|8lines hard/headlamp25|72.613888|74.317824|1.023466|1.030919|
|4lines hard/headlamp25|43.450368|44.236800|1.018100|1.007143|
|8lines analytic3/headlamp25|16.908288|17.039360|1.007752|1.007353|
|4lines sampled2/headlamp0|122.552320|123.666432|1.009091|1.006785|
|4lines analytic2.75/headlamp0|9.895936|9.830400|0.993377|**1.092105**|

All medians are within+2.35%; nine P95s pass5%. State9 P95 is9.961472->10.878976ms
and FAILS. Its Specular median/P95 is .720896->.655360ms, while Primary P95 rises
4.718592->5.570560ms and Direct2.228224->2.555904ms. Their source is unchanged,
but cache/layout interaction or external load is NOT excluded. Do not dismiss
the tail as noise or sum pass percentiles to manufacture a full-frame pass.

Hard8 Specular median .655360->1.966080ms and CPU encode1.3020->1.3552ms.
The prior streamed design's much larger overhead is reduced; these are separate
same-device experiments, not a direct same-run V3-vs-batch timing comparison.
Observed batch pipeline waits: Prepare471ms/Expand8080ms/Query5533ms/Local437ms/
Solar62248ms/Compose63ms. Not isolated compiler CPU or cold-cache measurements;
total startup, browser3FPS and native/mobile/XR acceptance remain OPEN.

## Evidence And Next Gate

`retained-batch-v5` in the existing pinned-parent CAS stores original owner,
sources, helpers, field, all images and timings. `batch-comparison.json` is
independently recomputed by the retained-capture tests, which also reject a
streamed record's layout/report masquerading as batch. Full renderer suite:
3660total/3580pass/80environment skips/0fail. Six batch modules with AND without
lines passed Naga. New host/builder checks14pass; broader focused58pass.
No frontend/native build or production deployment follows this unaccepted QA.

Do not rerun the unchanged variant to fish for a passing P95. Next useful
structural step is to keep the canonical384B continuation stable and put derived
query flags in a separate optional arena. Current576B layout changes otherwise
unchanged Prepare/Expand/Solar/Compose and their cache identity; avoiding that
coupling is valuable independently of whether it explains this tail. Preserve
all-state5% gating and require character-present/positive occlusion witnesses
before broader promotion. Original full project goal remains active.
