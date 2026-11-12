# OFF Atmosphere Stage Timing Owner

## Larger Batch Also Rejected

8380terminal0/333.982s.65536records/4194336B/32tiles: normal canonical31.653888ms
vs candidate60.293120ms; forced31.195136vs94.109696ms.174572attempts,0/1fallback,
zerooverflow and BYTEEXACT HDR bothcases. Fewerpasses improve the earlier observed
438ms outcome, but still FAIL original-renderer speed. No production promotion.
Raw timing/header/reports archived at docs/evidence/atmosphere-horizon-large-batch-20261112.
Only selected64Bpixel record retained from each4MiB sparse buffer; manifest records
fullsource buffer size/hash and crop slot39168. Do not pretend full sparse buffers
were archived. HDRhashes independently match earlier complete raw HDR buffers.
Single-order observations remain NOT paired sustained/P95/browser acceptance.

Existing cooperative factory uses legacy unbounded vec4f/scalaralpha semantics;
transport adapter does not supply current bounded integerbudget/RGB transmission.
Do NOT enable it as a shortcut. Next source-only candidate explores workgroup-local
phases with exact ordered admission and scatter, not global batch buffers.

## Actual Adverse Cost Result

25364terminal0/337.091s, RTX3060Ti/D3D12. Canonical-first fixed-order horizon
pair:32.571392ms canonical vs437.649408ms candidate. Forced repair pair:
36.503552ms vs465.174528ms. Both HDR byte-exact;174572attempts,0/1fallback.
This640tile candidate is NOT performant and must NOT be promoted. These are
single-frame component observations, not browser FPS or controlled P95.
Raw4timestamps/reports/counts/owner retained at
docs/evidence/atmosphere-horizon-stage-times-20261112. Raw HDRhashes match the
previous complete HDR artifacts, independently checked without duplicating buffers.

Next candidate permits capacities4096/16384/65536 only in horizon QA.65536 records
uses4194336B and32tiles512x10, max61440requests/tile: both packed16bit counters
remain below65536 with no carry. Capture derives tile15 and slot39168 for192,156;
no old312/2304 hardcoding. Source transport unchanged; dynamic buffers/scheduling.
Full larger-batch child8380/session70395 LIVE at
.air-agents/atmosphere-horizon-large-batch-20261112; poll SAMEowner before newGPU.

`createAtmosphereStageTiming({device,constants:{GPUBufferUsage,GPUMapMode}})` in
`tools/helpers/atmosphere-stage-timing.mjs` owns one4-query timestamp set and two
32-byte buffers. Requires enabled timestamp-query. QA-only integration below.

Single-use caller protocol:

1. Call beginValidation() OUTSIDE the comparison owner's own error scope, then
   pass `canonicalDescriptor(originalDescriptor)` to the actual canonical pass;
   it clones the descriptor and rejects any existing timestampWrites property.
2. After canonical pass.end(), call beginCandidate(encoder), encode the actual
   candidate tile/header/query/resolve/repair/counter-copy sequence, then
   endCandidate(encoder). Both boundaries are empty compute passes.
3. encodeReadback(encoder) resolves indices0..3 and copies32bytes. Submit that
   SAME encoder once; only then call await afterSubmit().
4. Call await dispose() to destroy resources after the submission fence. Failed
   or abandoned unsubmitted encoders instead require discardUnsubmitted:true;
   caller MUST discard them and never submit their commands afterward.

Result: {report:{canonicalMs,candidateMs,timestampsNs,...},rawTimestamps:Buffer}.
Timestamp units are nanoseconds divided by1e6 for milliseconds. Require
t0<t1<=t2<t3, safely representable positive durations, overwritten readback poison,
and no captured validation/uncaptured errors. Quantized zero durations reject;
no retries. Mapping/validation/fence wait has15-second timeout and device-loss
rejection. afterSubmit always unmaps; dispose still awaits the submission fence
before destruction, even after a rejected capture. Concurrent dispose is idempotent.

Candidate interval includes encoded tile/header/counter copies and boundary-pass
overhead. It excludes arm queue.writeBuffer uploads, CPU/browser, compilation,
and timestamp resolve/readback copies. Single fixed canonical-before-candidate
ordering is not ABBAAB, a sustained-clock/P95 result, FPS or performance acceptance.
Caller owns actual submit ordering, immutable scene inputs and complete interval
coverage; descriptor creation alone cannot prove canonical execution.

```text
node --test tests/atmosphere-stage-timing.test.mjs
```

Seven mocked tests pass, including nested scope ownership and failed boundary
unwind. Boundaries never pop a still-active inner comparison scope; outer catch
calls discardEncoding() only after owner.encode has unwound. The SAME encoder
wrapper identity is used for candidate begin/end/readback, not raw/proxy aliases.

QA HDR helper now exposes measureStages, runner AIR_ATMOSPHERE_STAGE_TIMING=1
requires horizonRepair. Canonical descriptor is timestamped before beginPass;
candidate is bracketed around the entire tile owner encode, not a single stage.
Fresh single-use timing owner per capture, raw32Bwords/report saved, fenced cleanup.
No browser/native renderer activation or performance acceptance.

Actual full-run child25364/session2352 LIVE, output
.air-agents/atmosphere-horizon-stage-times-20261112. Poll SAMEowner before further
GPU work; no current GPU timings or speed claims. Prior non-timed two-case repair
capture12012 independently passed HDR, including the poisoned-pixel control.
