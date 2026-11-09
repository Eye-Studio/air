# Rocket Compiler Isolation

Previous goal turn was PROGRESS: fuller grass and lit persistent smoke were
published as e11d2d3a4 with independent HTTPS verification. This turn does NOT
replace that runtime or claim the NVIDIA loading problem fixed.

## Actual Results

Same installed Dawn0.6.2 D3D12, RTX3060Ti, driver32.0.16.2114. No compiler
optimization/validation settings changed, no driver-cache clearing. These are
individual compile-only observations, NOT controlled cold-cache speed ratios,
dispatch cost, browser startup or game FPS.

| Source | Pipeline observation |
| --- | --- |
| Selected DirectLighting, no line lighting | 60s deadline; owned process killed at75s |
| Accidental unchanged repeat, initially named single-query | 42.490s; NOT a query-only result |
| Corrected one body query in original Direct entry | 11.616s, no diagnostics/errors |
| Independent canonical body query kernel | 11.802s, no diagnostics/errors |

The accidental repeat was caused by comparing `DirectLighting` against actual
`directLighting`. It is retained, not discarded or relabeled as an improvement.
The capture tool now asserts exactly one actual stage was transformed; CPU tests
run all three diagnostic variants and inspect their actual generated functions.
The two real query sources differ from baseline and each other. This also shows
why one timeout is not proof of a permanently hung compiler.

## Architectural Finding

Independent Codex shader review found all133 functions reachable in selected
lit DirectLighting (86259bytes, SHA256
df2ceb1d96acd467421d63011f5e6172dadb5ab9225adb74809c6d001f39281e).
Headlamp shadow mode branches retain repeated body/character queries even if
the lamp is off through uniforms. Body queries contain full relief marching
and terrain-patch DDA. Analytic line visibility additionally expands five
character queries. A finite-light color split alone leaves these query closures.

Next integration boundary is query production -> shared character/body query
kernels -> ordered visibility reduction, not another unused-function sweep or
weaker terrain/shadow mode. Retain original sample positions/addition order,
character-before-body headlamp vs body-before-character sampled-line early-outs,
canonical full intersection and subsequent emitter-distance predicate. Invalid
or unfinished slots must NOT become visible. Stream emitters with tile-bounded
scratch, immutable scene/view generation and queue-fenced lifetimes. Benchmark
dispatch/scratch cost before promotion; this is not yet integrated.

The existing root body-query factory supplies canonical dependency selection
and resource pruning. Selected public checkout does not contain this prototype;
using its output in this QA tool is not browser/native production integration.

## Process Ownership And Evidence

`tools/rocket-core-compile-bounded.mjs` owns one direct Node child, no shell or
process-name killing. Child requests device close at60s; parent kills only that
child at75s and waits for close. Adapter, completed phases and deadline receipt
are saved before async native work can remain stuck. Tests exercise normal and
failed exits, spawn failure and actual termination of a hanging child.

All four probe handles are terminal; HTTPS4173/Chrome were not stopped.
Retained archive: docs/evidence/rocket-compile-isolation-20261110/probes.zip,
87448bytes, SHA256a4946b4cc40eae8db5793ce2d8161e5597926655651bdca0a31686e3f75eab08.
Contains executed sources, exact layouts, adapter, phase/owner/deadline receipts
and stdout/stderr. Tests authenticate the failed and accidentally duplicated
observations as well as the two successful distinct modules. No GPU images or
timings of executed frames exist in this archive.
