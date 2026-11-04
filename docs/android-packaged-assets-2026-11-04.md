# Android Packaged Asset Mount

## Host Boundary

Ordinary native consumers still use filesystem image/model loaders. The Android
host now opens `air-runtime/manifest.json` and its exact named payload through
winit's AndroidApp AssetManager. It streams a verified immutable copy into the
application's private data directory, then installs that absolute filesystem
root before creating the shared game loop. No texture/character/rocket shader,
scene or loader formula is duplicated. Canonical assets remain in the repository
and APK; this runtime copy is not a substitute for permanent source assets.

`native/src/platform/packaged_assets.rs` is host-independent; Android supplies
only the byte-reader/private directory. Manifest SHA256 selects an immutable
cache root. Every file's size/hash and the exact marker are checked even on reuse.
Corrupt/partial caches fail closed without replacement or developer-checkout
fallback. Existing Android root is immutable; no process environment mutation.

Manifest v1:1..2048unique portable `assets/...` files, lowercase SHA256,
<=1MiB manifest/256MiB individual/512MiB total. Reject traversal, controls,
Windows-reserved/ambiguous names, case collisions and file/directory conflicts.
64KiB streamed copies enforce exact length/hash, exclusive staging, marker last,
atomic no-replace publication, and complete verification before exposing a root.
Errors clean only the staging directory created by this invocation. Private
directory ownership/ACLs are the host's contract; this does not defend against
hostile concurrent filesystem mutation. No broad cache pruning is performed.

Android uses the kernel renameat2 syscall without depending on a newer public
bionic symbol; Windows uses MoveFileExW without replacement; Linux/macOS have
their no-replace primitives. Unsupported host/kernel/filesystem operation errors
fail closed; no plain-rename fallback. Actual Android syscall behavior still
requires execution on a device, not only Rust compilation.

## Package Input Staging

`tools/android-assets-package.mjs` reuses nativeRuntimeAssets rather than copying
the whole web asset tree. It validates/hashes every regular source path first,
refuses existing destinations and source symlinks, checks copied bytes, then
writes the manifest last. Output is an APK assets source directory, NOT an APK,
installer, rights clearance or native/browser feature-parity assertion.

Actual current authoring exporter +16assets staged61590451bytes to ignored
`.air-agents/android-apk-assets-20261104-v1/air-runtime/`. Manifest SHA256:
`965ae3d60d833d424444536164b1756e27ad74f8c237f40743a2ec8cff616676`.
No source FBX/reference poses/private files or full streamed-world datasets are
included. Existing third-party/rocket/astronaut redistribution gates remain open.

## Checks And Limits

Initial Windows core run10PASS/1FAIL caught std::fs::rename replacing an empty
racing cache directory. Kept the failing race test and changed Windows publication
to explicit no-replace MoveFileExW. Final results are recorded after rerun.
Node tests cover allowlist/bytes/SHA/case, missing/escaping paths and portable IDs.
The headless `asset-package-probe` reuses the exact extractor to check real staged
payload and cache reuse; no GPU/window/device is involved.

APK linking/packaging, NDK, signing, touch/controllers, on-device AssetManager,
surface lifecycle/GPU/frame/thermal behavior and iOS app host remain open. No
native window, emulator or web server is started by these tools. No web deploy
or Earth FPS improvement is claimed.

## Executed Acceptance

Final Windows platform tests22PASS/.06s include11extractor cases plus11existing
filesystem mount tests. Initial Windows race failure was fixed without weakening
the reproducer. Unix-only symlink test is not executed on Windows. Independent
review found portable-ID mismatches and an unbounded probe manifest read; both
fixed, portable alias/C1/prefix regressions added, probe read now <=1MiB+1byte.

Actual staged payload probe:16archive reads, all61590451bytes materialized and
reverified, same-manifest second open bypasses archive inputs. Final rebuilt
probe reverified existing cache with0archive reads, GPU dispatches0/APKfalse.
First fresh run predates the bounded probe-manifest read and nonbehavioral
DirBuilder warning fix; final valid-cache reuse uses their final source.

ARM64 Android cargo checkPASS3.19s and x86_64 emulator ABI checkPASS18.33s;
final unchanged-source rechecksPASS.95/.91s,65existing warnings. Desktop ordinary
checkPASS3.65s/54existing warnings. These are real target-specific Rust checks,
not Android linking/kernel/AssetManager runtime. SHA2 is pinned0.10.9 and all
new lock entries came from the cached dependency closure; no dependency upgrades.

Final Node3289total/3234PASS/55skip/0fail58200.8591ms after Cargo terminal.
Filtered actual reports, manifest and final source hashes are retained in
`docs/evidence/android-packaged-assets-20261104.json`. No browser build required:
no browser runtime or WGSL source changed. One scoped Codex worker implemented
extractor/tests and reviewed coordinator integration; no paid Cursor retry.
