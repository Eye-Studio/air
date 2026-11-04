# Native Filesystem Resource Mount

Android successor: docs/android-packaged-assets-2026-11-04.md. AssetManager
streams the allowlisted APK inputs into a fully hashed private mount before
App creation; consumers keep this filesystem API. Both Android ABI cargo checks
and actual Windows16asset extraction/reuse pass. NOT APK/device/runtime parity.
Desktop selection below is unchanged; Android never borrows the host checkout.

## Actual Implementation

`native/src/platform/assets.rs` owns filesystem resource discovery outside game,
physics and graphics policy. Selection order:

1. Absolute `AIR_RESOURCE_ROOT`, containing an `assets/` directory. An invalid
   explicit value is an error, never a request to fall back.
2. `assets/` beside the running executable, independent of process working dir.
3. `Contents/Resources/assets/` for a `Contents/MacOS` executable layout.
4. Source checkout only under `cfg(debug_assertions)`; release has no source-path
   fallback. Otherwise report the missing package and explicit override option.

Identifiers passed to `resolve`/`read` are slash-separated relative `assets/...`
paths. Empty/dot/parent components, backslashes, drive/colon and absolute paths
reject. This is an identifier contract, not a symlink sandbox or untrusted-mod
security boundary. Filesystem failures retain the resource path in diagnostics.

Actual game consumers: texture warmup uses fallible `resource_root()` inside its
worker, preserving the existing failed-textures UI; astronaut geometry, rigid
rocket mesh/atlas and Jolt rocket source-contact data use the same platform
selection. The old `textures::project_root()` name remains as an explicit
expecting wrapper for existing diagnostics/tests, not a game warmup panic path.
Compile-time generated WGSL/game config includes and test oracle source paths
are intentionally unchanged. No browser or shared scene/shader source fork.

## Reproduce And Evidence

```powershell
cargo check --offline --manifest-path native/Cargo.toml --bin gl-native --bin texture-load-probe --bin pro-trace-probe --bin native-medium-bindings-probe
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native platform::assets::tests
cargo build --offline --manifest-path native/Cargo.toml --bin texture-load-probe
node tools/verify-native-resource-mount.mjs <target>/debug/texture-load-probe.exe <new-empty-staging-directory>
```

The verifier copies only the actual lab/character texture demand and CPU probe
to an isolated package, launches from an unrelated working directory, compares
decoded bytes' fingerprint against the original explicit source mount and
requires a broken explicit override to fail. It does not delete directories,
launch the game, create GPU devices or open windows. Use a new empty destination;
it refuses to overwrite an existing staging run. It is not a complete package
builder and deliberately does not claim the rest of the game assets were copied.

Actual Windows evidence in `docs/evidence/native-resource-mount-20261104.json`:
both decodes produce 81787544 RGBA bytes / fingerprint `8d95c16d1dfc8aa3`;
the copied EXE reports its sibling resource directory; invalid explicit mount
fails with exit101 instead of borrowing source assets. Input texture hashes and
exact process output retained. Probe-only error uses `expect`; game paths return
errors to their existing owners. No image/GPU/FPS acceptance is implied.

Eleven independent pure-std tests pass both via standalone rustc and in the
actual gl-native test target (128 other tests filtered). Coverage: priority,
missing/non-directory/relative explicit roots, macOS layout on Windows, no-root
error, exact binary reads, invalid IDs, missing files; no process env mutation.
Four-bin offline check passed2.95s. Jolt-enabled check initially failed because
plain PATH lacked CMake; using the existing native-toolchain.ps1 with already
installed CMake/libclang passed12.50s, no install/download. Cached CPU probe
build and relocation run passed. Cargo and the full Node suite are serialized.
Full Node suite: 3105 total / 3054 passed / 51 opt-in skips / zero failures,
58639.604 ms. AIR_WGSL_VALIDATE was not set in this run; this is not a rerun of
the previous eight reflection/Naga gates. No WGSL changed in this checkpoint.

## Open Release Gates

This removes hard-coded development-machine runtime loads; it does not create
an Android APK, iOS app, store package or archive-backed Android AssetManager.
Actual mobile/bundle providers, signed hosts, all required assets, portable DXC
dependencies, release-mode relocated game images/input/lifecycle and device
performance remain separate gates. macOS path policy tests on Windows are NOT a
Mac build. No public deployment or default rendering/performance change.
