# Native CPU Skin Stream Fusion Candidate

Measured lead: current native Earth and Lab character preparation costs about
6ms (`docs/native-earth-profile-2026-11-06.md`). This candidate shares influence
weight/index/matrix reads across the existing position and normal transforms.
It changes no matrix, arithmetic order within either stream, normal handling,
vertex count, BVH, ray/raster shader, model transform or temporal history.

Before measuring: admission requires bit-identical full output on authored and
blended poses, unchanged original APIs, and a paired full-mesh CPU benchmark
with at least 24 alternating-order windows and reused allocations. Require
at least 5% lower component median, no p95 regression, and at least 18 of 24
paired wins before ordinary-path integration. Otherwise keep the production
path unchanged and close this trial rather than rename/retry it.

A component win alone is not FPS acceptance. Ordinary integration additionally
requires native checks and actual current-image/frame-cost evidence. Earlier
GPU-skinning/refit trials remain rejected; this is a distinct exact CPU change.
No browser acceleration, platform parity or public performance claim follows.

## Accepted Native Integration

`Pose::positions_and_normals` now feeds native character initialization and
per-frame preparation. Standalone `positions`/`normals` APIs remain unchanged.
The method shares influence reads, keeps f64 expression/accumulation order and
f32 output conversion, and reuses both caller-owned output vectors. This is
portable Rust inside the shared native library, not a Windows shader branch.

Independent `pose_fusion_tests.rs` checks every vertex of the actual 65,691-
vertex model across all 18 reference poses and additional clip/blend/time cases.
Bit comparisons include zero/negative-zero weights, invalid indices on skipped
influences, zero normals, shrinking/growing/reused buffers and fresh buffers.
Both exact full-mesh tests passed; existing Three-reference tests also passed.

Opt-in CPU benchmark, same dev package opt2 as the measured ordinary app:

```text
cargo test --locked --offline --manifest-path native/Cargo.toml \
  --features native-jolt --lib benchmark_fused_full_actual_mesh \
  -- --ignored --nocapture --test-threads=1
```

24 alternating-order pairs, ten calls/window, precomputed 18 authored plus six
blended poses, reused allocations and black-box outputs. Median per invocation:
reference 1.562310ms, fused 1.362455ms (12.79% lower). p95 ratio 0.7484;
23/24 paired wins, paired median ratio 0.87395. All predeclared component gates
passed. These are component measurements, not total-frame cost or a GPU gain.

## Ordinary Earth Check

Actual owned A1/B/A2 Windows runs used the original EXE, newly built fused EXE,
then original EXE again. One window/process at a time; no builds/tests during
measurement. Vulkan RTX3060Ti, 1280x800 surface, 640x400 internal, native Jolt,
authored initial astronaut camera and unchanged video settings. All demanded
stages ready; discard first two final-revision windows, retain next eight
120-sample windows per CPU/GPU kind. Images inspected through Computer Use;
no stored PNG or numerical MRT readback is claimed.

| Median of window medians | A1 reference | B fused | A2 reference |
| --- | ---: | ---: | ---: |
| CPU character preparation ms | 5.95715 | 5.71810 | 5.94265 |
| CPU encode ms | 5.23323 | 5.23385 | 5.22083 |

Character preparation is about 4% lower against both controls. CPU encode is
essentially unchanged. Live physics/animation phase was not frozen; no claim
of an exact-image A/B, total-frame improvement, foreground FPS target or GPU
speedup. The exact stream oracle supplies deformation correctness separately.
No matched engine panic/validation/device/map error; retain present-mode warnings.
All three owned app processes were closed after QA.

Evidence: `docs/evidence/native-cpu-skin-fusion-20261106/acceptance.json` with
raw component pairs, retained native windows, executable/source hashes and
three complete compressed app logs. Original EXE SHA is the same baseline as
the prior current-native cost capture. Newly built Windows executable lives
in the existing local Cargo target; prior APKs/packages are NOT silently updated.

Checks: rustfmt check PASS; native-Jolt full library 190 passed/26 ignored;
native-Jolt all-targets check PASS/8.61s; current app build PASS/14.18s. The
ignored benchmark was explicitly run separately. Full Node suite: 3042 passed,
38 skipped, zero failures/88.315s. The total remains 3080; 12 prior skips now
execute because the generated physics WASM prerequisites are available locally.
No WGSL/browser/default quality change or web deployment.
