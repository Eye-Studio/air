# Retained Browser Earth Replay

## Implementation

Restored only `native/src/bin/specular-replay.rs` and its CPU loader from
research commit `b72853fb4`. This explicit diagnostic executable replays the
captured WGSL, explicit layouts, textures including all captured mips, buffer
bytes, dynamic offsets and tile-major grouped schedule. Production rendering,
shader generation, settings and deployment inputs are unchanged. The executable
is not included by `cargo build --bin gl-native` or Android's library build.

Removed the research vendor-IR test module and compile-statistics mode: their
vendor extension is not present in this tree. The replay now imports the same
`gfx/instance.rs` and `gfx/dxc_discovery.rs` compiler policy as the application.
It logs the actual compiler note. `legacyFallback:false` alone does not prove
DXC, because explicitly requested FXC also sets that flag to false.

The loader hashes the actual header, original JSON bytes and complete payload
it loaded, rather than reserializing metadata or hashing a second file read.
CPU tests assert this digest and sensitivity to a valid payload mutation. This
identifies bytes, not an authenticated originating browser build.

Admission bounds file/JSON/payload sizes and validates resource extents,
contiguous parts, complete mips/layers, tile coverage, layouts and schedule.
Replay supports grouped, default 2D views, separate zero-offset buffers and
RGBA16F output. The captured dynamic parameter binding is 16 bytes plus each
tile's dynamic offset. Allocation alias identities are not captured. Unsupported
variants reject; they are not approximated. Imported files are diagnostic input,
not trusted shader source for ordinary game execution.

Every repeat restores inputs and poisons the independent output with half-NaNs.
Readback checks every unpadded halfword against the captured browser output.
Any mismatch/nonfinite output fails the process; there is no implicit tolerance.

## Actual Evidence

Four original AIRSPC files remain in Downloads: frames186,217,582,712, each about
434 MB. Tested frame217 is the useful reflected-ground view, not the inactive
orbital witness582. File length433945096, full788x559,26inputs,12tiles,
384-byte dry **Specular** records. Its global-relief binding18 is20635844bytes.
The 1104-byte dry **Glass** ABI is unrelated and is not substituted into it.

Loaded SHA-256:
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Historical provenance is research staged app.f39e493984 / character.173cd941e2,
based on9ecce547 plus host edits, single-point-v3/cloudsOFF, free camera near
23deg latitude/0deg longitude/370m altitude. It is NOT current public53394.
Historical browser output has28828 RGB pixels changed by reflected contribution.

RTX3060Ti, current Vulkan621.14 / DX12 driver32.0.16.2114:

| Backend | Mismatched Halfwords, Both Repeats | Max Absolute Error | Nonfinite |
| --- | ---: | ---: | ---: |
| DX12 / SDK10.0.26100.0 DXC | 323 | 0.0009765625 | 0 |
| Vulkan | 460 | 0.087890625 | 0 |

Both exit1, as required. First mismatch is pixel540,153/R, actual13495 versus
expected13496. The cause is unresolved; counts do not establish harmless
rounding, geometry correctness, browser/native parity or optimization acceptance.

Omitting Compose under Vulkan leaves all1761968 output halfwords NaN/mismatched
on both repeats and exits1. This proves the unwritten-output control detects
missing work. It is not a speedup variant. Raw logs are in
`docs/evidence/browser-specular-replay-20261106/`.

Initial restored DX12 replay used wgpu's default FXC, unlike the application.
Prepare89.8ms/Expand16.79s/Lighting54.61s compiled before it was deliberately
cancelled. Only the verified owned process25644 was stopped. Its partial log is
retained as **aborted-fxc**, not as completed evidence. The corrected run logs
the actual DXC DLL pair and completes. This fixes a diagnostic comparability bug,
not the user's current browser compilation issue.

Corrected one-process stage creation times (Prepare/Expand/Local/Solar/Compose):
DXC66.4ms/3.956s/7.476s/25.851s/84.8ms;
Vulkan37.3ms/1.970s/6.841s/21.001s/45.3ms. These are observed wall times, not
controlled cold/warm comparisons or a portable cache guarantee. Two GPU intervals
per backend exclude uploads, primary rendering, optics and presentation; they
are not FPS, an A/B speedup, or sufficient performance samples.

Executable SHA-256:
`963c1886878565212ced1a6c7ecf94a590ab30feb12feb16def5d66c7b0e1fec`.
Eighteen CPU tests pass, including imported compiler-discovery/policy tests.
Offline build passes. Offline all-target check passes in21.77s; existing warnings
remain. No full Node rerun/web build: no browser source, assets or shaders changed.

## Reproduce And Limits

```text
cargo test --locked --offline --manifest-path native/Cargo.toml --bin specular-replay
cargo build --locked --offline --manifest-path native/Cargo.toml --bin specular-replay
specular-replay.exe C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc dx12
specular-replay.exe C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc vulkan
specular-replay.exe C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc vulkan specularCompose
```

The current frame217 reference runs are expected to exit1 until the discrepancy
is diagnosed. Do not weaken exactness to create a green result. Capture files
remain local and are not committed. No Browser Use/CUA workaround, browser tab,
counter permissions, driver/security/power setting or application window was
changed. No public runtime was deployed for this diagnostic-only restoration.
Full performance/geography/water/platform goal remains active. Next useful gate
is explicit arithmetic/source divergence diagnosis or restored authorized
same-backend browser verification, not repeating the same failing replay.
