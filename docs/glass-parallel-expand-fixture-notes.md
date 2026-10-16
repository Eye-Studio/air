# Controlled parallel glass expansion

Implementation: `tools/glass-parallel-expand-fixture.mjs`; source/CPU checks:
`tests/glass-parallel-expand-fixture.test.mjs`.

The old stored-expansion witness copied one leg and varied only weights. That
cannot reliably expose selecting the wrong input leg. This fixture selects three
different original cases (offsets 0, 113, 239 modulo 370), including different
geometry, Hit payloads and flags, rather than synthesizing weight-only variants.

Contract: `glass-continuation-probe-v3`, input stride 480 bytes, continuation
record stride 3024 bytes, dispatch depths `[1,3,1,1,1]` for seed, expand,
lighting, compose, reference. Four contiguous blocks cover leg counts 0..3.
The 370 original input cases are repeated four times so input/output counts
match the existing probe convention. Each z invocation guards z<3 and legCount,
then writes only its own parent. All parents start poisoned; inactive parent
waterMode remains a numeric sentinel checked by compose. Leg0 preparation uses
the existing prepared-resolve fixture's exact condition, Hit and distance rule.

Both expansion and all downstream per-leg ports use the selected original
source case. Reference calls original generic glassShadeLeg on the ORIGINAL
unprepared source leg, never the candidate's prepared storage leg. CPU expected
RGB sums the independently computed original referenceGlassLeg results, already
weighted/scaled, with f32 additions in lane order. Alpha remains leg0's original
path distance, including for zero legs. Use the probe's existing f32 tolerance;
CPU transcendental results are not a bitwise GPU oracle.

CLI: `node tools/glass-parallel-expand-fixture.mjs <fresh-output.json>`.
Optional negatives: `--wrong-source`, `--wrong-destination`, `--missing-lane`.
The first two rotate active source/destination lanes; destination rotation is a
permutation, not a multiple-writer race. Missing lane1 leaves poisoned state.
All negatives retain the correct CPU expectations and unchanged generic GPU
reference. Numerical rejection of each negative is a required GPU gate, not
established by the Node source tests.

Production path traced: shared `shaders/webgpu/ray-glass-transport-builder.js`
generates expansion with continuationExpandPrepared; browser
`rhi/webgpu-glass-transport.js` dispatches each stage using stage.depth; native
`native/src/gfx/pro.rs` selects glassExpand. None is modified. Coordinator owns
native probe depth support in `native/src/bin/glass-continuation-probe.rs`.

Checks: `node --test tests/glass-parallel-expand-fixture.test.mjs` (8 passed).
Worker performed no GPU runs. Coordinator subsequently built the v3 runner and
executed all1480 positive cases successfully; all three negatives failed
numerically at case740 with unchanged tolerance. See
`docs/glass-parallel-expand-2026-10-16.md` for values and compile evidence.
Actual production/tiled scene images and performance remain open. No production
speedup or visual correctness claim.
