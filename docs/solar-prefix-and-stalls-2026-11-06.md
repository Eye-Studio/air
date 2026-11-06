# Point Angles, Solar Prefix And Real-Time Shader Sampling

## Decision

Neither candidate is admitted. Ordinary shader assembly, runtime defaults,
bindings and deployment are unchanged. These are retained-frame QA transforms,
not a shipped Earth performance fix. The full platform/performance goal is open.

| Vulkan A/B/A | Before Median / p95 ms | Candidate Median / p95 ms | After Median / p95 ms |
| --- | ---: | ---: | ---: |
| Bounded point angles | 18.012256 / 18.789376 | 17.721904 / 18.107328 | 18.017328 / 18.644192 |
| Solar empty prefix | 18.711712 / 19.782944 | 21.801696 / 22.854176 | 18.191008 / 19.905152 |

Each arm uses the same EXE, 20 draws, 16 reheats, first four draws excluded.
The fixed gate requires at least 5% improvement versus BOTH controls. Point
angles gain only 1.61..1.64%; prefix is 16.51..19.85% slower. No DX12 cost sweep,
ratio/coefficient/prefix-count/node-size sweep, activation or deployment follows.
All 120 measured native outputs retain SHA
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite halfwords and the ORIGINAL 460 browser-word differences, maximum
0.087890625. Strict child exit 1 remains; native identity is not browser parity.

Input is original retained217 SHA
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
EXE SHA `264770a8286b80ee756e0513354f008d252549b2455772868ac59c85a20997fd`.
Point candidate SHA
`dc8f09e4144ef14f0a7c341115ec239f2ab570ca8e79c3e018260c9e2d37eddc`;
prefix SHA `5314ae96496edd910fa01be0cae09af9e2f10b8033ce4f0ab58d0e9167fb998b`.

## Methods And Numerical Limits

`shaders/webgpu/point-angle-math.mjs` provides a degree-seven atan polynomial
only for positive bounded x and absolute slope <= 1/16; other inputs retain
atan2. `tools/point-angle-capture.mjs` pins three original stage hashes and edits
only the two point-coordinate angles. The ordinary renderer does not import it.
Exact-real remainder plus coefficient quantization is <= 4.045064636e-12 rad.
Selected unfused F32 samples reach 5.414646016e-9 rad with non-power-of-two
denominators. Neither is a portable F32 certificate. Signed zero is not retained
by the zero guard; subnormal division can flush to zero.

WGSL permits reassociation, qualifying fusion and subnormal flushing. Its atan2
accuracy bound does not cover every input, and division has its own error bound.
These requirements prevent promoting our sampled nearest-rounding model into a
universal guarantee; they do not establish an NVIDIA implementation error.
[Normative floating-point accuracy](https://www.w3.org/TR/2026/CRD-WGSL-20261026/#floating-point-accuracy).

`tools/solar-prefix-capture.mjs` reuses the append-only 45912-byte actor hierarchy,
restores four other ordinary stages, and modifies only the Solar camera-body
query. At most eight empty-domain advances happen before the first field sample;
the canonical 1024-step loop and subsequent math remain unchanged. A nonpositive
or NaN endpoint retries original tEnter. This retry does NOT certify the skipped
interior, full composed-field support or portable arithmetic. Numerical gate OPEN.
Actual Naga validation and Vulkan pipelines ran for these candidates; that is
separate from image correctness and cost acceptance.

## New Hardware Evidence

One ORIGINAL baseline was recorded with Nsight Graphics 2026.3.1 GPU Trace
Profiler, Real-Time Shader Profiler enabled, Ampere GA10x, Top-Level Triage.
Clocks explicitly unaltered, screenshots off, debug-layer disabling off.
Original grouped pass uses balanced stage markers, not split timestamp passes.
Start after four submissions, limit six, 1500 ms maximum collection. No driver,
security, GPU-counter policy, clock or TDR setting was changed by the coordinator.

The export has 3111 records: 51 parents and 612 records for each of five stages.
All 21 selected PCSampler metrics are present. `tools/analyze-nsight-regimes.mjs`
now exposes them using the existing strict bounded UTF8 TSV parser, explicit
missing values, full labels and per-label unweighted means.

| Label | Long Scoreboard L1TEX | IMC Miss | Wait | No Instruction |
| --- | ---: | ---: | ---: | ---: |
| Parent | 0.632612 | 0.011358 | 0.294075 | 0.080491 |
| Expand | 0.461776 | 0.055421 | 0.216502 | 0.032928 |
| Solar | 0.267793 | 0.145510 | 0.212109 | 0.078767 |

Units are sampled warps per elapsed cycle, NOT percentages or additive shader
time shares. Records are unweighted; parent and child counters MUST NOT be
summed. Periodic samples are merged and may include concurrent work. These are
observed counter names/values, not proof of a particular memory load, bandwidth
saturation, register pressure or spills. No prefix hardware comparison or static
register count has been obtained. The new evidence justifies source/instruction
attribution next, not another unchecked hierarchy variant.
[NVIDIA shader profiler](https://docs.nvidia.com/nsight-graphics/UserGuide/shader-profiler.html).

The proprietary trace is 1106185829 bytes and export peaked near 19 GB host RAM.
It remains local under `.air-agents/nsight-prefix-triage-20261106/baseline`.
No second recording was started. Both profiler and replay terminated; the
temporary accidental UI help window was identified and closed. REPRO_INFO with
host/user identifiers is excluded from tracked evidence.

## Reproduce And Remaining Gates

Tracked `docs/evidence/solar-prefix-20261106/` holds lossless compressed raw
regime/events and six cost logs, plus generated `baseline-stalls.json`.
Uncompressed regime SHA
`058df99a53c439e239d21e8d8b15d6a74fb58197ca0994be06e188c40473f2ac`;
event SHA `594da88510679ab0dec73b8a75c5e0f1c50028bc12a555f0b74a2282ca21c057`.
Decompress the regime file and run `node tools/analyze-nsight-regimes.mjs FILE`.
Candidate CLIs take original capture and NEW output path, refusing overwrite.
Source-dependent tests need the retained original artifact; skips elsewhere are
not GPU acceptance. Independent Codex worker reviewed both transformations and
authored math/prefix tests; coordinator integrated and measured. No paid Cursor
retry. No Browser Use or whole-scene FPS/visual verification this turn.

35 targeted Node tests PASS, zero skips on this host: nsight-regimes,
nsight-pcsampler, point-angle-math, point-angle-capture, solar-prefix-capture.
These do not execute GPU pipelines; actual earlier GPU runs are reported above.

NEXT: extract useful source/disassembly attribution from the EXISTING trace
before another high-memory recording or algorithm variant. Keep numerical
support certification separate from shader cost; do not repeat the rejected
point-angle or prefix tuning. Full ordinary Earth/browser/mobile acceptance and
actual public performance improvement remain unproved.
