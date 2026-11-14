# Split-color native host + Metal correctness — 2026-11-14

Status: bounded OFF correctness milestone. No Android build/install, Adreno
pipeline run or performance experiment. Default source selection remains
canonical. Shared shader math is unchanged from reviewed9fd45e53, including the
comment-masked unique waterContains authentication fix. Source-only predecessor:
[shared ABI receipt](specular-split-color-source-2026-11-14.md).

## Host contract

Assembler exports an isolated Lab graph `specular-split-color`, five shared
modules under `ray-profiles/lab/split-color/`. Exact source/metadata tests compare
the export to the shared factory, not a native shader rewrite. Android source
selection is compile-time opt-in `AIR_ANDROID_DRY_SPECULAR_SOURCE=split-color`;
the graph is explicitly available to Metal tests. No ordinary app activation.

`split_color_layout.rs` admits exact top-level/manifest mirrors, all five typed
layouts and offsets, three bank ranges/strides, capacity16384, ownership, stages
and sealed dry/nonworld params. AoS fields, unknown capabilities, aperture,
shadow-query and cooperative layouts reject. Build-time Naga independently
verifies actual group2/binding0 struct span4194304, fixed-array counts/strides,
offsets, element types and nested fields across all five modules. The previous
typed-array stride validation remains for canonical AoS graphs.

`ProTransportPass` uses an explicit Records versus Fixed storage enum. Fixed
binding minimum/allocation is4MiB, even at65x45; planning never interprets256
as an AoS stride. `plan_fixed` bounds tile capacity, dimensions, dynamic offsets
and device binding/buffer budgets before allocation. Existing AoS planning is
unchanged. Unsupported fixed metadata/limits select the canonical compact source
before pipelines/resources; if canonical allocation also cannot fit, its normal
admission still rejects. This is not universal recovery on undersized devices.

New sources have distinct paths/layouts and fresh pipeline/target owner identity.
Arc owner and graph revision prevent mixing equal-size AoS256 and banked targets.
Cached plans remain tied to those targets and captured viewport dimensions.
Compose uses read-only fixed binding; other stages retain typed read/write
access. No full176-byte leaf reconstruction or old Adreno whole-leaf adapter is
applied to the banked graph; an attempted mixed workaround rejects.

Captured views now retain source profile. Before any primary/lighting command is
recorded, the frame checks reflection-pass admission, including OFF reflections.
Banked execution requires Lab plus captured nonworld/no-water requirements and
an immutable water-free buffer owner. Mutable-water owners reject at view capture;
enabled-water uploads remain refused by the existing sealed buffer API. Geometry
uploads still follow the existing capture-before-submit caller contract; this
does not claim a new snapshot of every mutable scene byte.

## Executed verification

- CPU3/3 parser/profile tests, including the actual exported graph and positive-
  controlled metadata mutations; full profile-selection/absence suite12/12; planner9/9, including fixed small views, limits
  and tight partial/stereo-coordinate coverage; fallback1/1 actual source-contract
  admission/limit/malformed-bank controls.
- Native exact-export/catalog tests3/3. Cargo builds execute Naga validation of
  all exported sources, including the five fixed-bank modules; no skipped new gate.
- Actual Metal/AppleM4 production-frame test PASS. Open mirror65x45 retains five
  positive secondary-sky omission pixels; banked final and Specular intermediate
  are byte-exact against canonical, with NaN/A5 scratch poison and poisoned output
  images so stale destination pixels cannot make the comparison pass.
- Actual authored stereo views32+33 across65x45, shifted camera positions,
  resize37x19 and return65x45 preserve complete final/intermediate images. Each
  candidate view poisons scratch; candidate output images start poisoned. These
  are authored viewport controls, not runtime XR qualification.
- Full259x131 Lab fixture retains279actor pixels,2299full-BVH floor-shadow
  differences and280positive actor-velocity pixels. Full94800-triangle character
  remains. Final/intermediate outputs are exact through partial tails, stale
  target/revision rejection and OFF untouched-poison/ON recovery. Moving actor
  final, intermediate AND focus images also match canonical byte-for-byte.

Reproducible commands (usual local Jolt/CMake environment is required):

```text
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib split_color
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib transport_tile_plan
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib fixed_fallback_tests
AIR_GPU_BACKEND=metal cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib native_pro_frame_gpu -- --ignored --nocapture
node --test tests/native-split-color-export.test.mjs tests/native-scene-profile-export.test.mjs
```

Raw logs remain in the originating chat work directory. No measured startup,
GPU bandwidth, register pressure or whole-frame speedup is asserted. The shared
factory authentication CPU cost remains a startup consideration, not a measured
game-frame gain.

## Review boundary

Review this milestone before any Adreno/performance run. Metal acceptance does
not prove Android pipeline linking or useful frame cost. The new stores may
still trigger Adreno compiler failure; LeafInput160/Hit96 remain aggregate shade
inputs. Fixed4MiB small-view allocation can increase memory/startup cost. All
normal quality/model/equation settings remain intact; no phone was changed.


Subsequent [Adreno qualification](specular-split-color-adreno-2026-11-14.md)
FAILED first LocalLighting link on testedAdreno810/0800.46 withERROR_UNKNOWN
and device loss. Metal/source acceptance above is not Android support; no B
steady-state timing exists. Candidate remains OFF, accepted APK restored.
