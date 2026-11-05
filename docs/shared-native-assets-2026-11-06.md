# Shared Native Packaged Assets

## Integrated Scope

Selectively integrates the existing f80d47479/8b2009a11/c5d37c4b5 resource
implementation, not Android/iOS hosts or their research renderer/vendor changes.
`tools/native-runtime-assets-package.mjs` consumes the neutral authored runtime
inventory shared with Windows. `tools/android-assets-package.mjs` is a thin
wrapper, not a second inventory or an APK builder. Android and generic outputs
are tested byte-identical. Models/materials/gameplay/WGSL are not duplicated.

`native/src/platform/packaged_assets.rs::materialize` accepts a trusted host's
stream reader. Manifest v1, exact size and lowercase SHA-256 must agree. Limits:
1MiB manifest,2048files,256MiB/file,512MiB total. Ambiguous case aliases,
file/directory conflicts, traversal, Windows reserved basenames and linked
filesystem paths fail before acceptance. Streams use64KiB scratch, not a
whole-package allocation. Node publishes the manifest only after verified copies.

Rust writes exclusive private staging, verifies every stream, writes the marker
last and atomically publishes without replacing an existing directory. Linux/
Android use renameat2 no-replace, macOS renamex_np EXCL, Windows MoveFileExW with
no replacement/copy flags. Unsupported hosts/filesystems fail closed; no plain
rename fallback. A racing winner is accepted only after full verification.
Only exclusively owned staging may be cleaned. Existing corrupt payloads fail,
never silently overwritten. Verified reuse rehashes files but does not reopen
the archive. Cache identity is the exact emitted manifest bytes, not JSON order
normalization. Hash consistency is not publisher authenticity.

`assets.rs` additionally has the shared Android/iOS installed-root handoff:
mobile discover requires a prepared root, never an environment/build-machine
fallback. Desktop selection is unchanged. The Android AssetManager adapter and
actual host startup call were subsequently integrated; see
docs/shared-native-host-2026-11-06.md. iOS extraction is explicitly
unsupported here; a bundle/provider route requires separate host verification.
Do not claim shipping APK/IPA, signed archives or device lifecycle from this.

## Actual Evidence

`docs/evidence/shared-runtime-assets-main-20261106.json`: actual16assets,
61590451bytes; manifestSHA256
965ae3d60d833d424444536164b1756e27ad74f8c237f40743a2ec8cff616676.
Uses the generated rocket authoring from the actual current-main release build,
not an unrelated handwritten mesh path. Package remains publicationReady:false,
apkBuilt:false; this payload does not include binary/runtime DLLs or notices.

`docs/evidence/shared-runtime-assets-materialized-main-20261106.json`: actual
Rust CPU probe consumes that payload, opens16archive entries, then reuses the
verified output with zero new archive reads. GPUdispatches0/APKinstalledfalse.
Windows execution validates the Windows publication path only, not mobile/Unix
syscalls. No device, window, browser, security or driver setting was changed.

Reproduce with a NEW output/private directory, retaining the manifest unchanged:

```powershell
node tools/android-assets-package.mjs <generated-rocket-mission.json> <new-staging-directory>
cargo test --locked --offline --manifest-path native/Cargo.toml --lib platform::
cargo build --locked --offline --manifest-path native/Cargo.toml --bin asset-package-probe
<target>/debug/asset-package-probe.exe <staging>/air-runtime <absolute-private-directory>
node --test tests/native-runtime-assets-package.test.mjs
```

23platform tests PASS,132filtered; includes malformed/oversize IDs, truncated/
oversized/wrong-hash/read-error streams, corruption, competing publication and
mobile missing-root rejection. Unix symlink test requires a Unix host and is
not claimed from Windows. Five scoped Node tests PASS; full bounded Node suite
3033total/2975PASS/58opt-inSKIP/0FAIL,74666.4839ms. Probe build passed1.35s.
Actual native texture-demand tests with AIR_RESOURCE_ROOT pointing at the
verified materialization passed2/2,153filtered,17.66s. This confirms ordinary
CPU consumers can read the output, not a mobile host startup or rendered image.
Five-bin locked/offline native-Jolt-enabled check passed2.47s. Host setup used
existing CMake/libclang and restored process environment afterward. Desktop
production does not compile the unused extractor module; its Windows path is
exercised by the independent CPU probe and unit tests instead.

## Open Gates

Trusted private storage/ACLs are a host responsibility; checks do not defend
against hostile concurrent filesystem mutation. No actual mobile archive API,
APK/IPA signing/installation, touch/lifecycle, sustained GPU/thermal/FPS, XR or
store acceptance. This native-only integration changes no shader/default/web
asset, so public runtime7f84e1b8 is unchanged. Earth FPS remains independently
open pending real hardware/caller evidence.
