# Complete Specular Stage Attribution

## Result

Previous continuation048664916 made progress by rejecting unresolved short
Dawn intervals. This continuation uses existing native Vulkan replay to measure
the complete five-stage,12-tile grouped Specular transport, not one query tile.
No engine source, settings, shader quality/budgets or public deployment changed.

Actual child25724 exited1 in42.795s. Ownership/cap cleanup passed. The strict
exit remains the historical browser-image mismatch, not a waived tolerance:
all8 outputs SHA6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39,
460 halfword differences, max0.087890625, zero nonfinite values. There was no
runtime shader validation/device-loss error in the retained log.

Whole grouped dispatch times, in original repeat order, ms:

```text
79.482016 19.568480 19.361472 19.627904
19.450432 19.558592 19.388096 20.613984
```

The first sample is retained, not silently discarded. Later-seven medians below
are descriptive attribution only, NOT a new warmup policy or stability/speedup
acceptance. Whole later-seven median19.558592ms excludes all other render passes.

| Stage | All-eight Median ms | Later-seven Median ms |
| --- | ---: | ---: |
| Prepare | 1.190912 | 1.181696 |
| Expand | 8.158720 | 8.116224 |
| Local Lighting | 0.186880 | 0.186368 |
| Solar Lighting / Sky | 9.580544 | 9.530368 |
| Compose | 0.368128 | 0.366592 |

Expand+Solar account for80.61% of the first sample and90.52..91.35% of EVERY
subsequent sample. This supports focusing on those two stages, not a new
Prepare-only optimization. It does not identify their internal terrain, sky,
occupancy, stall or long-tail costs. Source-size or compile time is not GPU cost.

## Provenance And Method

- Unchanged published-wrap capture:
  `b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d`, local
  `.air-agents/relief-wrap-217-20261106.airspc`.788x559,12 tiles,384B records.
- Existing replay EXE:
  `92d9ff44d3041299e9a141b4985cf18cd545205035fcf3149949ee69bd62340a`,
  `C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/specular-replay.exe`.
  Both file hashes were checked immediately before launch.
- `AIR_REPLAY_REPEATS=8`, `AIR_REPLAY_REHEAT=0`,
  `AIR_REPLAY_SHADER_MODE=optimized`, `AIR_REPLAY_COMPILE_PHASES=0`;
  positional arguments: capture, `vulkan`, `profile-stages`.
- The existing `AirOwnedProfilerJob` definition was loaded from the parsed
  owner script, not rewritten. Same6GiB Job,120s wall,4GiB free-memory floor,
  256MiB polled output cap, hidden suspended creation and owned-only cleanup.
  No extra app window or GPU-policy/counter/clock changes.
- Ray/image dump variables were removed with PowerShell `Remove-Item Env:...`
  and restored afterward. An initial pre-GPU failure (child13696) retained an
  empty compile-phase variable; its stderr and empty stdout remain evidence.
  It is NOT a GPU timing sample. Explicit0 and actual environment removal fix
  the setup; assigning null through string-coercing APIs is not sufficient.

`native/src/bin/specular-replay.rs` restores captured inputs before every
checked draw and poisons output. All60 stage/tile dispatches occur in one
grouped compute pass. Outer GPU timestamps bracket the graph; inner timestamp
pairs bracket each dispatch and are summed by stage over tiles. Tick deltas
are multiplied by `queue.get_timestamp_period()`, unlike Dawn JS nanoseconds.
Compilation/uploads/poisoning/readback are outside the GPU brackets. Timestamp
instrumentation can itself affect execution; this is attribution, not an A/B.

Observed pipeline-creation walls include Solar24518.6ms and Expand2164.0ms.
These are not cold-cache or controlled compiler comparison results.

## Verification And Next Work

`docs/evidence/specular-coarse-profile-20261107/` contains lossless successful
and pre-GPU-rejected logs/owner receipts plus byte/hash manifest. Successful
stdout SHAbe2f0dba3e611366da4cc946c454c8bf329f5f34c7b784e10e3e58b605f8770e.

Five focused tests pass/0skip:

```text
node --test tests/specular-coarse-profile-evidence.test.mjs tests/transport-stage-profiling.test.mjs
```

They verify actual8 outputs, five measured stages, finite positive durations,
stage-sum containment and cost dominance, without converting strict image
failure to acceptance. Independent source review confirmed timing semantics.

Next distinguish Expand/Solar per-tile long tails and internal cost on actual
captured inputs, retaining complete transport totals. Existing native queries
already capture per-tile pairs but currently print only stage sums. No repeated
Sun deduplication, packing/fusion/cache or cooperative-sky rescue: those trials
are closed. The cooperative overview's stale no-GPU claim is corrected here.
Full frame/browser FPS, shader-startup fixes, native/browser parity and all
original gameplay/geography/water/platform gates remain open. Goal ACTIVE.
