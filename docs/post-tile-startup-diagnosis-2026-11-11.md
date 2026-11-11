# Post Tile Startup Diagnosis

## Result

The104second interval between tile-neighbor and Blit stage labels in the full
RHI capture does NOT isolate compiler work in tileNeighborMaxMain. Standalone
owner29404 completed in657ms on RTX3060Ti/D3D12. Canonical tileMax compiled in
21.010ms, neighbor19.297ms; runtime-bounded variant72.354/36.774ms. These are
one observed API wall interval per pipeline, not cold-cache or repeated compiler
statistics. The variant has no demonstrated startup benefit and is not shipped.
Do not repeat it or infer104second savings from stage labels.

Candidate `.air-agents/post-loop-bounds-20261111` changes only post.js loop
bounds to the equivalent ordered eligible ranges. Three CPU tests pass;
actual shared WGSL executed for six rectangles (full, nonaligned stereo halves,
inset, one pixel, empty). All24 paired rgba16float output buffers were exact,
including nonzero dominant/noncollinear velocities. No GPU errors;59 resources
destroyed. Input is seeded rgba32float focus/depth, explicit unfilterable-float
layout,208B actual PostUniforms,512x320. This is NOT the exact production input
format/layout or complete frame/startup performance acceptance.

Reproduce only if a new hypothesis needs it:
`node tools/post-tile-bounds-gpu.mjs <dawn/index.js> <fresh-out> <canonical-root> <candidate-root>`.
One owned child,360second deadline, no browser mutation or automatic retries.
The evidence archive stores inputs, both generated shaders/factories, all raw
outputs, timing records and owner state.1310017 bytes, SHA-256
`2a8bd52a68d3160c46cc8d28751babb0b53e46ce8961548e7a33f4354c515343`;
`tests/post-tile-bounds-evidence.test.mjs` authenticates and recomputes parity.

## Next Measurement

`tools/helpers/compilation-timeline.mjs` is QA-only and opt-in through
`AIR_PIPELINE_TIMING=1` in rocket-rhi-frame-gpu.mjs. It records module SHA/byte
count, API start and completion, entry points/constants, compilation-info calls,
resolved/rejected state. It preserves actual native module/pipeline objects,
descriptor identities and backend receiver binding. Two mock tests pass;
actual instrumentation of a full RHI startup remains OPEN. API wall intervals
still include driver queueing/scheduling, not isolated compiler CPU. Never use
instrumented startup as ordinary browser FPS or cold-cache evidence.

A separate shared atmosphere candidate is being prepared to reuse duplicated
12sample unoccluded quadrature without changing sample count/terrain queries.
It has no GPU qualification yet; do not conflate it with the rejected tile trial.
