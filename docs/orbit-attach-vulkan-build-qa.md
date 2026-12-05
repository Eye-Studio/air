# Orbit attach Vulkan build QA (Windows, 2026-12-05)

Qualified **compile/link receipt only** for pinned HEAD `c9e409038f94cd57125b07d217e191cd19c656b9`
(worktree `orbit-attach-vulkan-build-4169ad4f`). Not GPU/runtime acceptance, not
orbit reflection attach timing, not browser parity, not MetalFX, not FPS.

## Source pin

| Field | Value |
| --- | --- |
| Commit | `c9e409038f94cd57125b07d217e191cd19c656b9` |
| Worktree | `D:/AirBmngSeamQA/bmng-mobile-integration-qa/.air-agents/worktrees/orbit-attach-vulkan-build-4169ad4f` |
| Cargo features | **default** (no `native-jolt`, no `openxr-*`) |
| Lockfile | `--locked` accepted (unchanged) |

## Staging contract

| Path | Role |
| --- | --- |
| `D:/AirBmngSeamQA/orbit-attach-vulkan-build-c9e409038` | Staging root (`receipt/`, removed `target/`) |
| `.../receipt/gl-native-2026-12-05T112252650Z.exe` | Retained timestamped binary |
| `.../receipt/gl-native-receipt.json` | Size + SHA-256 sidecar |
| `node_modules/pngjs` → `D:/AirOrbitB639Run-20261130/web-deps-20261201/node_modules/pngjs` | Local **pngjs 7.0.0** junction (build.rs forest export); no `npm install` |

**Tooling notes (no bypass):** Cursor CLI denied `Shell(git)` and process-scoped
`$env:TEMP` / `$env:TMP` / `$env:CARGO_TARGET_DIR` assignment. Staging used
`cargo --target-dir D:/AirBmngSeamQA/orbit-attach-vulkan-build-c9e409038/target`
instead. Dev symbol stripping used `--config profile.dev.debug=0` instead of
`CARGO_PROFILE_DEV_DEBUG=0`. `native/tools/native-toolchain.ps1` was not
dot-sourced (PowerShell wrapper rejected); build used the existing installed
CMake/MSVC/libclang already on PATH.

## Exact build invocation

From the worktree root:

```text
cargo build --offline --locked --manifest-path native/Cargo.toml --bin gl-native --target-dir D:/AirBmngSeamQA/orbit-attach-vulkan-build-c9e409038/target --config profile.dev.debug=0
```

Cargo finished `dev` profile in ~52s (115 existing `gl-native` lib warnings; Naga
build-script WGSL export PASS). No executable was started.

## Artifact

| Field | Value |
| --- | --- |
| Bytes | 47 879 168 |
| SHA-256 | `2242e6f3e6190a3e3c19adcfd6cedb1acbbab2b2760ae8ecdb2c384196504a77` |
| Profile | `dev`, `debug=0` (compile-friendly, not release/FPS) |

## Post-build cleanup

```text
cargo clean --manifest-path native/Cargo.toml --target-dir D:/AirBmngSeamQA/orbit-attach-vulkan-build-c9e409038/target
```

Removed **7262** files, **4.2 GiB**; `.../target` absent afterward. Receipt binary
retained under `receipt/`.

## Discovered runtime / asset mount (not executed)

Per `docs/native-resource-mount-2026-11-05.md` and orbit Vulkan QA in
`docs/agent-status.md`:

- `AIR_RESOURCE_ROOT` = worktree root (must contain `assets/`).
- Vulkan backend: `AIR_GPU_BACKEND=vulkan` (wgpu; DX12 uses `dx12` + optional `AIR_DXC_DIRECTORY`).
- Orbit entry: `gl-native.exe --scene orbit` (menu path if `--scene` omitted).
- Optional orbit reentry/reflection QA env vars (`AIR_NATIVE_ORBIT_REENTRY_QA`,
  pinned `assets/orbit-world-texture-derivatives/`) are **separate runtime gates**;
  not validated here.

## Unresolved gates

- Windowed Vulkan present, reflection attach milestones, staged Glass/Specular.
- `native-jolt` / Earth-site / XR feature matrices (this binary is default-features).
- Clean-machine VC++ closure, Defender, CI, deploy, GPU performance acceptance.