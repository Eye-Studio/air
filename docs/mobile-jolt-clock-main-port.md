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

Checked out tree: `5942b982206ca3a30494edf41bf11a3a77d2919c`. Offline host CPU only.
Process PATH used existing VS2022 BuildTools CMake 3.31.6-msvc6 + Ninja 1.12.1
+ MSVC 14.44; `LIBCLANG_PATH` =
`D:/Air-QA-Temp-20261120/llvm-toolchain/clang+llvm-19.1.7-x86_64-pc-windows-msvc/bin`
(existing). Worker `node_modules` junction → read-only
`D:/Air-QA-20261120/node_modules` (pngjs; no npm install).
`TEMP`/`TMP`/`CARGO_TARGET_DIR` on `D:/Air-QA-Temp-20261120/jolt-clock-local-tests-*`.

```text
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib real_jolt_
→ exit 0; test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured;
  262 filtered out; finished in 0.47s
  (pause/gap/analog/fixed-step clocks + lab/tube/ring/terrain real Jolt contacts)

cargo test --offline --manifest-path native/Cargo.toml --lib host_lifecycle
→ exit 0; test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured;
  230 filtered out; finished in 0.00s
  (suspension preserves scene/camera/pending load; repeated suspension safe)
```

No device/APK/GPU/CI/Gradle. Source Adreno redraw continuity remains an
unresolved runtime gate on this tree.
