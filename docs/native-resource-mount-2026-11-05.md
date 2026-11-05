# Native Desktop Resource Mount

## Integration

Selective integration of the existing fb149fab2 desktop mount; no wholesale
research merge, mobile host, shader, default or scene changes. The platform
layer owns discovery in `native/src/platform/assets.rs`, outside gameplay and
graphics. Priority:

1. Absolute `AIR_RESOURCE_ROOT` containing `assets/`. Invalid explicit values
   fail rather than silently falling back to a developer checkout.
2. `assets/` beside the running executable, independent of working directory.
3. `Contents/Resources/assets/` for a `Contents/MacOS` executable layout.
4. Checkout fallback only under `cfg(debug_assertions)`; no release fallback.

Texture warmup uses fallible discovery inside its existing worker and reports
failure through the existing textures status. Astronaut geometry, rocket mesh,
atlas and source-contact geometry use the same platform selector. The legacy
`textures::project_root()` wrapper remains for diagnostics/tests only.
Compile-time WGSL, authored configuration and test fixture paths stay unchanged.

Asset identifiers reject absolute, parent, dot, empty, drive/colon and backslash
components. This is a trusted filesystem contract, not a symlink/junction
sandbox. An incomplete selected package fails its reads: it must not silently
mix files from another root. Texture names from trusted compiled material JSON
remain joined directly under the selected root.

## Verification

After the shared-library refactor2026-11-06, use `cargo test --lib` for the
tests below; the former --bin gl-native ownership is historical evidence.

Commands run serially with the existing Cargo target cache:

```powershell
cargo check --offline --manifest-path native/Cargo.toml --bin gl-native --bin texture-load-probe --bin pro-trace-probe --bin native-medium-bindings-probe
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native platform::assets::tests
cargo build --offline --manifest-path native/Cargo.toml --bin texture-load-probe
node tools/verify-native-resource-mount.mjs <target>/debug/texture-load-probe.exe <new-empty-staging-directory>
```

Four-bin check passed22.49s, actual gl-native test target11PASS/0FAIL/132filtered,
probe build passed11.51s. Cargo validates generated WGSL via Naga, not GPU
pipelines. Existing vendor/dead-code warnings remain. Native-Jolt-enabled
gl-native check also passed20.38s, including the rocket contact reader. Used
the existing native/tools/native-toolchain.ps1 and installed CMake/libclang;
process environment restored afterward, no downloads or installations.

Actual relocated CPU witness:
`docs/evidence/native-resource-mount-main-20261105.json`. The copied executable
loads actual lab/character textures from an executable-sibling package while
running from an unrelated working directory. Explicit original and relocated
mounts both decode81787544RGBAbytes, fingerprint8d95c16d1dfc8aa3. Invalid explicit
root fails101, never borrowing the checkout. Receipt retains texture hashes,
EXE hash and process results. No game window, GPU device or driver/security
setting was opened/changed. Read-only independent platform review found no
remaining production checkout-root reader or missing probe module wiring.

Full Node suite, bounded to four workers and serialized with Cargo:
3002tests/2944PASS/58opt-inSKIP/0FAIL,69491.4936ms. `git diff --check` passed.
No new web code or WGSL was introduced; no web data cook/deployment was needed.

## Limits

This removes a desktop installation blocker, not all packaging gates. The
verifier copies only lab texture demand, not the complete game. Full release
package assets/notices, installed Jolt runtime, installed-game images/input,
macOS runtime, Android archive access, iOS host/signing and all VR routes remain
unaccepted here. No Earth FPS, startup compiler or visual fix is claimed.
Native-only changes do not match the web deployment path filter; the existing
published runtime7f84e1b8 remains unchanged.
