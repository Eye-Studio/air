# Reproducible SPIR-V Sample Associations

## Implementation

`tools/analyze-nsight-source.mjs` reads the actual exported source table, without
opening Nsight UI or its high-memory trace. CLI:

```text
node tools/analyze-nsight-source.mjs docs/evidence/nsight-short-shaders-20261106/expand-source.csv.gz
```

`tools/bounded-csv.mjs` is the shared quote-aware CSV framing used by both source
and pipeline-prefix readers. Pipeline API/4MiB/10000logical-row limits remain
unchanged. Source reader bounds16MiB/100000logical rows, compressed input8MiB,
and gzip expansion16MiB. File reads are fixed-size bounded even after stat;
UTF8 decoding is fatal. Quoted embedded WGSL/multiline text is data, never code
to execute. Exact13-column source header required, one short metadata heading
(actual10fields), then exact13-field numbered records. Multiple shader sections
are rejected rather than mixing ID namespaces. No generic tail-column mapping.

Names are resolved in a separate OpName pass; ambiguous aliases remain unnamed.
Current OpFunction plus preceding OpLine associate samples syntactically.
New function, OpFunctionEnd and OpNoLine reset the appropriate context. Unknown
names, missing locations or unrecognized operations keep their samples in
explicit unresolved groups. Safe-integer totals conserve counts in function,
operation and function-operation views. Unknown-function and unknown-line totals
are independent/possibly overlapping, not additive categories.

An empty exported sample cell means no samples; explicit0 is retained. Unavailable
markers `--`/`N/A`, malformed/nonfinite/fractional/overflowing counts reject,
not zero-fill. The CLI omits the full record list but emits deterministic summary
and20top rows; API retains the underlying parsed records for further checks.
This is NOT a SPIR-V validator, instruction reordering oracle or high-level
debug-correlation recovery. Input listing order is assumed to be the exported
instruction order. Reported assembledWGSLLine is an OpLine association, never a
current JavaScript generator filename/line or hardware-PC/SASS address.

## Actual Historical Fixture

Tracked raw source CSV decompressed SHA
`ab504233043febbde2cbfefb1951c21c08db307dbed74e2bb6e6e505daffa4a6`,
shader label `comp.10000.spv (6ad19d915da98d8d)`. This is ORIGINAL217 BEFORE the
published exact-wrap optimization. Method/profiler limits:
docs/nsight-short-shaders-2026-11-06.md. Do NOT use its sample shares as the
current post-b58a distribution or as recoverable milliseconds.

16780source rows,1453sample-bearing rows,743266samples; all associated with a
named function and preceding OpLine in this selected export. No unassigned
function/line samples in THIS fixture, not a guarantee for another recording.

| Function | Samples | Interpretation |
| --- | ---: | --- |
| globalReliefWrapX | 108323 | Two OpSRem rows account for104288; already addressed by published guard |
| parentERPDirectionalTrace | 90727 | Historical scope; deferred validity candidate did NOT pass cost gate |
| pointFusionLocalTrace | 66772 | Sample association only, not a certified acceleration target |
| intersectGlobalReliefDistance | 45296 | Mixed control/geometry work, not an iteration-time measurement |
| pointHeightCoordinate | 41968 | Prior small-angle candidate failed fixed5% gate |

OpSRem source rows5434/5429 associate assembled WGSL lines320/319 with
71399/32889samples. Nsight high-level correlation still says UnknownHL/SPIRV,
and ShowDisassembly was disabled. The parser cannot turn these observations into
SASS stall dependencies, register-limit causality, elapsed-cycle percentages,
GPU time or scene FPS. Aggregate views overlap and must NOT be summed together.
Generated reproducible summary:
`docs/evidence/nsight-short-shaders-20261106/source-associations.json`.

## Verification And Next Work

39targeted testsPASS/0skips: source10/pipeline8/regimes11/PCSampler6/ERPcandidate4.
Includes actual portable tracked fixture, total conservation, unknown/ambiguous
names, debug-context resets, invalid counts/headers, quotedmultiline data,
file/gzip/UTF8 budgets and deterministic CLI output. Existing shader pass assembly
PASS; this is not GPU compilation. Actual ERP candidate Naga/pipelines/cost are
separately recorded in docs/erp-row-validation-2026-11-06.md:NOTadmitted.
No full web/native build needed for these QA-only changes; renderer unchanged.
One reused Codex worker implemented/tests/review; coordinator integrated,
reviewed/strengthened unknown-marker handling and ran real cost gate. No paid
Cursor retry, new profiler recording/UI, driver/counter/security/clock change.

NEXT obtain one bounded SHORT profile of the PUBLISHED wrap source before
choosing another algorithm from stale percentages. Reuse the known50ms/one-
submit/4096cycle collection recipe, not the1.1GB/23GB-working-set recording.
Compilation remains a separate unmet gate: Naga/wgpu timings are not Chrome's
actual frontend/driver startup. Official Dawn offers a WIP Node binding for
isolated WebGPU diagnostics; it is NOT installed or used here, not a substitute
for ordinary browser acceptance, and not permission to enable unsafe toggles.
[Official Dawn node documentation](https://dawn.googlesource.com/dawn/+/refs/heads/main/src/dawn/node/README.md).
Full original performance/geography/water/platform goal remains ACTIVE.
