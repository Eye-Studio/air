# Paired Local Emitter Candidate

Status: implemented, GPU scheduling parity passed; warm-cost REJECTED. OFF.

The rejected nine-record batch used 2160 bytes per pixel and forced 128-square
tiles. This candidate reuses TWO original 240-byte records per logical pixel.
Five rounds cover nine emitters; the unused final partner must remain inactive
without touching stale sample origins. Each round retains producer, body,
character, body and reducer ordering. Per-emitter visibility accumulates into
separate scalar elements of the base record; shading keeps original sum order.

No sampling counts, roots, energy formulas, device budgets or default host
catalogs change. This is not permission to treat inactive/missing work as clear.

## Owner Preparation

`tests/transport-tile-policy.test.mjs` confirms the existing planner accepts
480-byte logical records at 256 square (30 MiB), and falls back to128 square
(7.5 MiB) under a16 MiB storage binding limit. All15planner tests pass.
The exporter accepts optional `pairs` mode; GPU qualification accepts
`AIR_EMITTER_BATCH_PAIRS=1`, independently of candidate-only and serial-query
reference routes. These are test tools, not player-facing feature switches.

## Open Gates

Transform implementation/review, CPU source and odd-emitter guards, full Naga,
actual GPU images and costs are not yet accepted. Comparison against serial
query scheduling alone does not prove parity/cost against original Direct.
The broad startup/FPS/browser/native goal remains open.

## Executed Qualification

Eight transform tests and15tile-policy tests pass. All27 full WGSL modules
validate through Naga for lab/world-lines/world-single. No default catalog
changes. Child30080 completed197.330s/errors0,64exact finite F16 frames with
alpha1 versus serial240B query graph, positive headlamp/eight-line witnesses.
This is not original monolithic Direct parity or whole-game/native acceptance.
No live actor mesh/post/presentation is in this controlled fixture.

| Method | Serial ms | Pairs ms |
| --- | ---: | ---: |
| 0 | 5.898 | 6.554 |
| 0.5 | 7.143 | 7.799 |
| 1.5 | 7.209 | 7.799 |
| 2 | 8.716 | 9.404 |
| 2.5 | 7.537 | 8.356 |
| 3 | 6.193 | 7.438 |
| Headlamp off | 4.981 | 5.865 |
| All local lights off | 3.539 | 4.522 |

No measured mode improves. Reject activation. Do not repeat unchanged grouping
sweeps or raise memory/quality budgets. Previous all-emitter run's mode0 serial
median33.620ms differs greatly from this5.898ms; these separate runs are NOT a
controlled cross-candidate comparison or stable whole-game FPS benchmark.
Within this paired run all four alternating samples per variant are retained.

Candidate local-light API wait62.32ms, but prepare63.800s and solarVisibility
29.407s remain severe. No balanced cold-cache startup improvement claim.
Archive `evidence/direct-emitter-pairs-parity-20261116.zip`, SHA256
`d0d532c0349883e664d5f822283e3851499fc1b2919043c4bb1a088eb38c53ef`.
Replay checks all64images/timestamps. Worker and GPU owner terminal.
Next useful work is reducing actual repeated per-ray calculations/reads or
separating heavy sky preparation, not another scheduling-only permutation.
