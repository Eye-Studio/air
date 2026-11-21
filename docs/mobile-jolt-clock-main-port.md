# Mobile Jolt clock main port

Source: `f97fcfd9f3fe7bf2307d6b88c4ccba12df785f7e` /
`docs/android-mobile-input-and-frame-cost-2026-11-14.md` (clock section only).
Worktree HEAD baseline: `ef8e472937b082bd82343fcb1c68e94ab99956ed`. Main lacked
equivalence (`dt>.25` early return; Android sim advanced in `about_to_wait`).

## Ported behavior

- `GamePlayer::advance`: `accumulator=(old+min(dt,.25)).min(.25)` → 120 Hz /
  ≤30 steps; no unbounded catch-up.
- `pause_clock()` clears remainder + pending jump; App calls it on suspend and
  any `Focused` change, also resetting host `last_frame`.
- Android: `update_frame` once on `RedrawRequested`; desktop still owns tick in
  `about_to_wait`. Forest/Jolt scene ownership unchanged.
- Renderer/tile/compact/profiling deltas from the source doc were not imported.
- Tests ported: slow 1/3s touch-analog vs 90 fixed steps; pause/remainder/jump;
  10s gap → exactly 30 steps; NaN/Inf input rejects kept.

## Files

- `native/src/player/gameplay.rs`
- `native/src/lib.rs`
- `docs/mobile-jolt-clock-main-port.md`

## Verification (actual)

```text
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib real_jolt_
→ FAIL: joltc-sys build needs cmake (not installed). No retry/install.

cargo test --offline --manifest-path native/Cargo.toml --lib host_lifecycle
→ FAIL: native build.rs Forest export needs package `pngjs`. No npm install.
```

No device/APK/GPU/CI. Source Adreno redraw continuity remains an unresolved
runtime gate on this tree.
