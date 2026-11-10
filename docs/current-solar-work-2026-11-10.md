# Current Solar Work Observation

Research39fc048fb adds tools-only integer work diagnostics without replacing
physical colors/records/Compose. Actual D3D12 current-v3 frame qualification
preserves84complete ordinary buffers, with deterministic counters across three
repeats in each of two terrain cohorts. This is not a GPU timing/FPS result.

Resident512x320/Sun36/truev3/fusion/4m geometry: root calls by other, sky-view,
camera-Sun, volume-Sun are11469/50584/50584/607008; iteration totals are
105838/739407/404672/105366. Two volume roots reach1024 iterations at pixels
350,273 and412,251. That does NOT prove exhaustion or numeric stagnation.

The dedicated64B/pixel buffer uses an explicit ninth storage binding only in
the diagnostic harness; ordinary renderer resource limits/layouts are unchanged.
Ten focused source/readback/archive/Naga tests pass. Full source, actual scene
and integer/physical readbacks, exact provenance and limitations are retained:
[Current Work Qualification](https://github.com/Eye-Studio/air/blob/39fc048fb/docs/current-solar-work-2026-11-10.md).

Next capture the two actual roots' arguments, sample indices, return class and
last solver state before changing traversal. Do not reduce iteration budgets,
infer cost from counts or retry old historical captures unchanged. Repeated
camera-origin answers also cannot be cached across corrected secondary origins.
No application/runtime/public release changed; daytime performance remains open.
