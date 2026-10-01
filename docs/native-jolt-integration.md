# Native Jolt backend foundation

Bounded owning adapter for a real Jolt Physics world on the native host.
This is **not** the game default and is **not** wired into `gl-native` play/UI.
Do **not** treat this document as game/native parity or default-Jolt acceptance.

## Binding choice

| Candidate | Registry | Notes |
| --- | --- | --- |
| **SecondHalfGames/jolt-rust (`joltc-sys`)** | **crates.io `0.3.1+Jolt-5.0.0` (chosen)** | Published 2025-01-27 on crates.io; package metadata `Jolt-5.0.0`; vendors JoltC + Jolt 5.0.0 sources; builds via CMake + bindgen |
| SecondHalfGames `rolt` | same version line | Thin safe wrapper; incomplete vs full JoltC surface on 0.3.1 — adapter uses `joltc-sys` FFI directly |
| cohaereo/jolt-rs | no crates.io physics release | Git workspace only; also requires CMake + bindgen/libclang |
| All8Up `jolt-sys` | `0.1.5` (2022) | Stale; not used |

Pinned dependency (optional feature only):

```toml
joltc-sys = { version = "=0.3.1", optional = true }
```

Cargo resolves the published crate version **`0.3.1+Jolt-5.0.0`**. No arbitrary prebuilt Jolt binaries.
This is a precise crates.io pin, not a claim that the crate is “maintained” indefinitely.

## Feature flag

- Feature name: `native-jolt`
- Default off: existing `cargo check --bin gl-native` stays free of Jolt/C++/libclang
- Probe binary requires the feature: `jolt-physics-probe`

Honest status: **not** selected in native settings, **not** replacing `air_physics` contacts or the player controller.

## Adapter contract (`native/src/physics/jolt.rs`)

- Owns `PhysicsSystem`, body interface, temp allocator, job system, layer filters
- Explicit `rebuild_scene` / `rebase` / `step` / `step_scene`
- **`scene_revision` owns rebuild** from authored descriptors. Authored sphere centers are **not** a live teleport/sync API
- Automatic rebase anchors from the **live Jolt pose** of sphere 0 when `|live - anchor| > REBASE_LIMIT` (180 m), not from `scene.spheres[0].center`
- World pose stays `f64`; `world_to_local` subtracts the simulation `anchor` **before** narrowing to Jolt `f32`/`Real`
- Static oriented boxes + dynamic spheres with friction/restitution; mass via shape density
- Gravity: `joltc-sys` 0.3.1 exposes **no** `SetGravity`; uses Jolt default `(0,-9.81,0)` scaled by per-body `GravityFactor`
- `step` / `step_scene` reject non-finite or `<= 0` `dt`
- Drop removes bodies and native resources (process-global type registration kept; `BodyInterface` is owned by `PhysicsSystem` and not double-freed)

## Build requirements

1. Rust toolchain (existing)
2. CMake on `PATH` (VS 2022 Build Tools ships one under `Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin`)
3. MSVC C++ toolset (VS 2022 Build Tools)
4. **libclang** for `bindgen` (`LIBCLANG_PATH` → directory containing `libclang.dll`)
5. `BINDGEN_EXTRA_CLANG_ARGS` with quoted `-I` to MSVC `include` and Windows Kits `ucrt`

### Reproducible Windows command

```powershell
powershell -File native/tools/run-jolt-probe.ps1
# optional reuse of a prior joltc-sys C++ build:
powershell -File native/tools/run-jolt-probe.ps1 `
  -CargoTargetDir "C:\Users\f-sai\dev\gl\.air-agents\worktrees\native-jolt-backend-foundation-20261001-f9230639\native\target"
```

The script discovers VS2022 CMake/MSVC/ucrt, resolves `LIBCLANG_PATH` from `-LibClangPath`, existing env, or the repo-local verified package under `.air-agents/toolchains/libclang-18.1.1/.../clang/native`, scopes env, restores on exit, and does **not** download or change global installs.

Manual equivalent used on this host:

```text
LIBCLANG_PATH=C:/Users/f-sai/dev/gl/.air-agents/toolchains/libclang-18.1.1/libclang-18.1.1.data/platlib/clang/native
CMAKE_GENERATOR=Visual Studio 17 2022
PATHprepend=<VS2022 BuildTools CMake bin>
BINDGEN_EXTRA_CLANG_ARGS=-I"<MSVC 14.44.35207/include>" -I"<Kits 10.0.26100.0/ucrt>"
CARGO_TARGET_DIR=<prior foundation worktree>/native/target
```

## Executed evidence (corrective, primary and isolated commit audit, 2026-10-01)

Command:

```powershell
powershell -File native/tools/run-jolt-probe.ps1 `
  -CargoTargetDir "C:\Users\f-sai\dev\gl\.air-agents\worktrees\native-jolt-backend-foundation-20261001-f9230639\native\target" `
  -LibClangPath "C:\Users\f-sai\dev\gl\.air-agents\toolchains\libclang-18.1.1\libclang-18.1.1.data\platlib\clang\native"
```

| Check | Result |
| --- | --- |
| `cargo check --offline --bin gl-native` (feature off) | **pass** |
| `cargo test --features native-jolt --bin jolt-physics-probe` | **4/4 pass** (`world_to_local`, `validate_dt`, OBB separation, convex radius) |
| `cargo run --features native-jolt --bin jolt-physics-probe` | **ALL ASSERTIONS PASSED** (real Jolt 5.0.0 via `joltc-sys@0.3.1+Jolt-5.0.0`) |

Probe lines (actual):

```text
pass fall_and_rest y=0.4800 vy=0.0000 rebuilds=1
pass oriented_box_blocking obb_frames=62 min_signed=-0.0000 n=(-0.707,0.000,0.707) |vz|=2.598; aabb_frames=107 n=(-1.000,0.000,0.000) |vz|=0.000
pass two_dynamic_spheres contact=1 flips=0 sep_final=1.994 vx_contact=(-0.633,0.633) vx_final=(-0.332,0.332)
pass substeps_advance_farther y1=9.98912 y4=9.99319
pass planet_scale_translated_equivalence pos_err=0.000e0 vel_err=0.000e0
pass rebase_continuity x=681.2 rebases=3 rebuilds=1->4 post_stable=4
pass cleanup_and_recreate y=0.4800
pass invalid_dt_rejected
```

Prior foundation candidate compiled the real solver and passed fall/rest only; OBB final-`x<1.6` was an invalid finite-wall invariant (sphere slid off the end, `x≈5.42` after 180 frames). Corrective probe uses per-step signed closest-point separation / normal-velocity / deflection while inside the wall’s finite extent, plus AABB comparison so missing OBB rotation fails.

Primary review tightened wall penetration to 0.035 m on every in-extent sample.
Inward velocity must stay above -0.3 m/s during consecutive touching states;
the first discrete entry into Jolt's contact slop is not misclassified as a
resolved contact. At least three resolved-contact samples are required.
The isolated commit audit excludes unrelated graphics/player WIP and also
passes the default renderer check, four adapter unit tests and all solver cases.
Runner discovery has no user-specific paths or implicit worker cache selection.

Host-only libclang18.1.1 was extracted from the Windows x64 wheel in
[PyPI](https://pypi.org/project/libclang/18.1.1/), SHA256
`4dd2d3b82fab35e2bf9ca717d7b63ac990a3519c7e312f19fa8e86dcc712f7fb`.
It is not committed or installed globally.

## Remaining game-integration gates (unmet)

1. Wire adapter into native lab/orbit/Earth step path; retire manual `air_physics` contacts for dynamics
2. Player/support/jump/locomotion ownership matching browser Jolt facade
3. Arbitrary gravity direction (`SetGravity` or newer binding) for planet-up frames
4. Orbital ring constraints still post-step (browser same gap)
5. Native settings default = Jolt only after runtime acceptance on all three scenes
6. Matched browser/native contact tolerances and performance evidence

**Not claimed:** game/native parity, default native Jolt, UI/app launch validation.
