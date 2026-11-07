# Specular Per-Tile Attribution

## Implementation

Previous continuation6613269ce made progress by identifying Expand/Solar as
the dominant complete transport stages. This continuation preserves the same
GPU work and exposes the per-tile pairs already recorded by `profile-stages`.

`native/src/bin/specular-replay.rs::decode_profile_timestamps` decodes the exact
outer-plus-tile-stage packet. It checks the existing8192-query cap, packet
extent, stage IDs, positive finite period, ordering and enclosing outer bounds.
Positive deltas cannot silently underflow to zero milliseconds. Equal endpoints
emit `ms:null, measurable:false`; the existing stage sum stays compatible.

Each profiling output now adds `tileStageDispatchMs`: tile-major/stage-minor
rows containing tile/stage indices, ID, actual tile metadata, decimal-string
start/end ticks, milliseconds and measurement status. `timestampPeriodNs` is
also emitted. Both fields are null outside profiling. Query writes/counts,
dispatches, barriers, submits, input restoration, source/resources and the old
stage-sum conversion/accumulation order are unchanged. This is QA tooling,
not an ordinary browser/native rendering change.

## Actual GPU Result

Owned child31724 exited1 in8.171s on Vulkan/RTX3060Ti. Same published wrap
captureb22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d;
same8 repeats/0 reheats/optimized shader policy as the prior coarse profile.
Same6GiB/120s/256MiB ownership/caps and unchanged clock/counter policies.
No GPU validation/device loss or cleanup error was observed. The strict exit1
remains the historical browser mismatch:460 halfwords/max0.087890625,
zero nonfinite, all8 native outputs retain
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`.

All480 tile-stage intervals are measurable and reproduce the exact stage sums.
Timestamp period is1ns; differences are taken as u64 before float conversion.
The eight complete grouped-dispatch times range19.361760..19.708128ms;
median19.549680ms. This is NOT complete-frame timing or a speedup comparison.

All-eight medians, milliseconds:

| Tile | Origin | Extent | Expand | Solar |
| --- | --- | --- | ---: | ---: |
| 0 | 0,0 | 256x256 | 1.158144 | 1.041408 |
| 1 | 256,0 | 256x256 | 1.586688 | 1.648640 |
| 2 | 512,0 | 256x256 | 1.489408 | 1.336320 |
| 3 | 768,0 | 20x256 | 0.008192 | 0.008192 |
| 4 | 0,256 | 256x256 | 0.635904 | 2.027520 |
| 5 | 256,256 | 256x256 | 1.540608 | 1.370624 |
| 6 | 512,256 | 256x256 | 1.722368 | 2.022912 |
| 7 | 768,256 | 20x256 | 0.008192 | 0.008192 |
| 8 | 0,512 | 256x47 | 0.008192 | 0.007168 |
| 9 | 256,512 | 256x47 | 0.010240 | 0.008704 |
| 10 | 512,512 | 256x47 | 0.008192 | 0.007168 |
| 11 | 768,512 | 20x47 | 0.008192 | 0.008192 |

The prior single-tile query investigations used tile5. It is not the most
expensive Expand tile, nor either of the two most expensive Solar tiles.
Tile6 is now a specific independent target for real ray/termination/internal
cost inspection; Solar tile4 matters too. These medians alone do not prove
divergence, register stalls, field iteration counts or a particular cause.
Unequal edge-tile area/eligibility must not be compared as equal workloads.

## Verification And Reproduction

Old executable92d9ff44... was hash-checked and preserved at
`.air-agents/specular-replay-pre-tile-profile-20261107.exe` before build.
New binary SHA:
`1fbfebb7a6744f7f94cd9b2b66dd8a6b43a7909bbb23b8909a498cabc24874ad`.

```powershell
$env:CARGO_TARGET_DIR='C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017'
cargo test --locked --offline --manifest-path native/Cargo.toml --bin specular-replay
cargo build --locked --offline --manifest-path native/Cargo.toml --bin specular-replay
```

31 Rust tests pass,0 ignored. The GPU invocation uses the preceding receipt's
owned launch procedure and environment, but this new pinned executable and
fresh `.air-agents/specular-tile-profile-20261107-a` output. No dump variables
or profiler flags other than `profile-stages` are added. A quick observed
pipeline creation is not proof of a portable/cold shader-cache improvement.

32 related Node tests pass,0skip, including
`tests/specular-tile-profile-evidence.test.mjs`: actual60rows per repeat,
tile geometry/order, all480 exact BigInt deltas, stage sums, output identities
and strict failure are checked. Independent read-only review found no bugs.
Lossless logs, owner receipt, Rust test/build output and hashes are retained in
`docs/evidence/specular-tile-profile-20261107/`; raw stdout SHA:
`b4b1824b22d3a722835ab7514c7423c17b23b1dab7a7afba13e3eb1ce041a8ac`.

Next inspect actual hot tile6 (and Solar4) rather than repeat tile5 cache or
cooperative trials. Preserve full transport cost and image gates. No ordinary
deployment/FPS/native-browser parity acceptance; original goal remains ACTIVE.
