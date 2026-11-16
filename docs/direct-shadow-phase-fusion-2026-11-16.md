# Ordered Local Shadow Phase Fusion

## Motivation

Current-source assembly at 24a2a7a54, dry world, 32 spheres, line lighting,
global relief, no clouds, primary sky miss enabled:

| Direct graph | Local WGSL bytes | Functions | Unique pipelines | Dispatches/tile | Scratch B/pixel |
| --- | ---: | ---: | ---: | ---: | ---: |
| Canonical | 86658 | 133 | 5 | 5 | 16 |
| Existing shadow-query split | 23569 | 34 | 9 | 50 | 240 |

The split local module contains no terrain functions: its shadows are already
read from query results. The canonical local module retains the terrain query
closure. These are CPU source/schedule counts, not GPU/compiler measurements.
They explain why another source-only reduction is insufficient evidence.

The earlier query split already failed frame-cost gates; the visibility-loop
rewrite also failed full-RHI tails. Neither is promoted or repeated unchanged.
See `rocket-local-query-candidate-2026-11-11.md` and
`local-visibility-loop-rhi-2026-11-12.md`.

## Candidate And Gates

An OFF pure graph transform combines ordered body/character/body query phases
per sample lane, preserving original state transitions and canonical query
functions. It targets inter-pass dispatch and scratch traffic, not fewer shadow
samples or weaker terrain precision. Prepare, reduction, local radiance,
solar visibility/color and composition must remain intact, including ambient
and emission when local emitters are disabled.

Implementation: `shaders/webgpu/direct-shadow-phase-fusion.mjs` exports
`fuseDirectShadowQueryPhases`. It accepts only guarded legacy 240B lane-query
graphs; paired, pixel-dispatch, composed, altered and repeated graphs reject.
It merges exact shared helpers and preserves the other seven module sources.
Each lane retains state locally over three ordered phases, then writes once.
One body query callsite and one character callsite remain in the source;
driver unrolling is not controlled or measured.

Nine emitters now require 32 rather than 50 dispatches/tile, and one emitter
requires 8 rather than 10. Unique pipelines drop from 9 to 8. Scratch remains
240 B/pixel. These are launch counts, not timing or active-query reductions.

19 focused tests pass, including seven actual generated modules validated by
Naga and 1,960 state-machine cases derived from the generated phase loop versus
an independent serial oracle. Helpers/query formulas, guard prefixes, all
unaffected stages and immutable inputs are compared. Test command:

```text
node --test tests/direct-shadow-phase-fusion.test.mjs tests/direct-shadow-query-builder.test.mjs tests/direct-transport-cost-ledger.test.mjs
```

No RHI/frontend activation is authorized by source counts or unit tests.
Naga validation is complete; required next gates are same-device raw sample-state and
visibility comparison across headlamp/line modes, zero/inactive/error lanes;
then complete image and inclusive frame-cost comparison with real terrain and
animated character. Startup and ordinary browser FPS remain separate gates.
No production source imports this candidate.

## Actual GPU State Gate

The changed candidate executed on RTX 3060 Ti / D3D12, two separately owned
bounded children: E1 PID19420 exit0/4.890s and E9 PID4996 exit0/10.242s,
neither deadline expired. These elapsed times are complete probe durations,
not frame times or controlled cold compilation comparisons. No browser tab,
server, production deployment or security setting changed.

Each role covers 21 synthetic primary-hit cases at 13x7, with identical poison
initialization and separate legacy/fused scratch buffers. All 21 complete
91x240-byte buffers per role are bit exact. All valid-case RGB words also match
the original unsplit local-light reference exactly. Both GPU error lists empty.

| Witness | E1 (headlamp only) | E9 (line capability) |
| --- | ---: | ---: |
| Blocked final sample lanes | 1420 | 213 |
| Clear final sample lanes | 1164 | 251 |
| Body-off changed color channels | 168 | 204 |
| Triangle-BVH-off changed color channels | 27 | 179 |
| Additional line-light channels | 0 | 204 |

Independent verifier `tests/direct-shadow-phase-fusion-evidence.test.mjs`
recomputes scratch/color equality, query errors and every witness from raw
bytes, and rebuilds the executed fused/body/character WGSL from current source.
The existing historical query evidence tests still pass, unchanged.

Archive `docs/evidence/direct-shadow-phase-fusion-20261116.zip`: 528292 bytes,
SHA-256 `d00cfa3541a2778436806a1195b257b32bcf518ba0714f17faaabb8c041e3e5c`.
It retains 267 files: owners, reports, inputs, raw outputs, executed WGSL and
the changed harness/transform source snapshots. Reproduction uses separate
fresh output directories:

```text
node tools/direct-local-query-bounded.mjs <dawn-index> <fresh-output> unlit-fused
node tools/direct-local-query-bounded.mjs <dawn-index> <fresh-output> lit-fused
```

Independent worker review found no dispatch/readback false-positive, but
confirmed limits: globalRelief=false; synthetic hits and local-stage subset
only (no directPrepare/solar/compose); E9 final lanes represent only emitter8,
although earlier visibility values remain and E1 independently witnesses head
lanes. Invalid-state/count injection occurs in reduction, so it tests reducer
rejection, not malformed input entering the fused query. Missing individual
body/character phase controls are explicitly excluded because those dispatches
no longer exist. No detailed-terrain/full-scene/native/image/frame-cost or
startup acceptance follows. Next qualify actual detailed-field query results,
then complete real-RHI images and inclusive cost; do not repeat this unchanged
synthetic cohort as performance evidence.
