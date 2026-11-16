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
No GPU pipeline, dispatch, image, frame-time or native runtime acceptance has
been performed for this changed candidate. No production source imports it.
