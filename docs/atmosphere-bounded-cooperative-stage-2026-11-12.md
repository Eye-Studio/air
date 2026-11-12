# OFF Bounded Cooperative Atmosphere Source

## Actual Compilation And Pending Full QA

Initial3868terminal1/0.547s: invalid vec2i(u32,u32) constructor, no pipeline.
Corrected to vec2i(vec2u(x,y));9492terminal0/11.622s, RTX3060Ti/D3D12. Pure pipeline
4.979s, counted4.907s APIwall, diagnostics/errors0. Raw source/report/owner and
initial failed diagnostics retained at docs/evidence/atmosphere-bounded-cooperative-compile-20261112.
This is auto-layout compile only, not dispatch, explicitRHI, HDR or speed acceptance.

Optional counts:true adds one QA storage binding atgroup2/binding0, one u32/pixel.
Final coordinator sums12initialized requested flags (0..12); no atomics. Host
poisons655360B for512x320, requires every slot<=12 and sum174572 for frozen horizon.
Default shader adds no binding. Counted layout stays within8storage buffers.
Uniform barriers/shared storage reviewed (~4.7KiB), but actual FMA/materialization
equivalence and per-pixel query identity remain unproven by source tests.

QA-only boundedCooperative option uses actual same-frame canonical comparison,
explicit production group0/1+countgroup2, dispatch128x320x1. No global requests,
tiles or cache/repair pipeline. Timing brackets one cooperative pass; countbuffer
upload/readback copies excluded explicitly, original fxTemp immutable. Whole HDR
finite/BYTEEXACT gate unchanged; no renderer activation.

Full child21516/session11307 LIVE at .air-agents/atmosphere-bounded-cooperative-full-20261112.
Prior UI/near-ground/Sun/budget/counter flags +BOUNDED_COOPERATIVE1+STAGE_TIMING1;
gather/tile/fixed/horizon/scalar flags0. Poll SAMEowner before otherGPU work.

`buildAtmosphereBoundedCooperativeStage(source,{selector})` in
`tools/helpers/atmosphere-bounded-cooperative-stage.mjs` accepts only actual
assembled bounded source SHA256
2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5.
Returns source, entryPoint qaBoundedCooperativeMain, workgroupSize[16,4,1],
pixelsPerWorkgroup4 and dispatch contract ceil(width/4),height,1.

## Graph And Admission

No global requests, buffers, bindings, passes or renderer changes. Four pixels
share64 invocations:12 sample lanes and coordinator lane12 per pixel (13..15 idle).
All invocations reach all four unconditional workgroup barriers, even tail,
disabled, water, ring and empty-path pixels. Every shared slot is initialized.
Host must admit finite primary inputs, mono full-target resolution/zero eye offset,
immutable original fxTemp/G-buffer/scene, and exact horizon predicate from the
pinned applyProEffectsAtmos. Outside horizon/viewport admission, host must use the
canonical shader; this candidate deliberately does not write those pixels.

Coordinator preparation uses the original bounded prefix, including unchanged
ordered integrateAtmosphereSegmentUnoccluded for unoccludedUpper, budget reserve
and integer conversion. Only the traceBody block is removed: admitted original
call passes false. Sample lanes use an exact source slice for sample position,
density, transmission, unoccluded Sun OD, scatter coefficient and segmentScatter.
The coordinator then evaluates the original associated potential expression,
ordered12 transmission updates and integer-budget admission. Shared per-sample
potential preserves that result for the final ordered scatter sum.

Only retained sample lanes call the original intersectGravityBody once each,
using original position/bias and !(hit>0) comparison. No query result changes
later budget admission or transmission in the pinned source. The final
coordinator accumulates scatter in original order and constructs
AtmosphereTransport(scatter,RGBtransmission). Canonical cloud/glow composition
tail is copied byte-exactly. Water bypass and no-integration pixel behavior stay
as original. No scalar opacity, lower sample count, terrain cap or field changes.

## Verification And Limits

```text
node --test tests/atmosphere-bounded-cooperative-stage.test.mjs
```

Six source/CPU-reasoning tests pass: pinned admission, exact extracted expressions,
unchanged query/unoccluded helpers, uniform barrier placement/initialization,
canonical compose tail, and100 seeded F32 sequencing controls. These tests do NOT
establish WGSL compilation/uniformity validation, compiler arithmetic equivalence,
query counts, GPU HDR equality, source reassociation behavior, preparation speed,
or runtime performance. Shared-memory value materialization and independent-lane
execution require actual qualification. No GPU jobs run for this implementation.
Legacy cooperative tests are not acceptance evidence. Candidate OFF/unregistered;
no commits or application integration.
