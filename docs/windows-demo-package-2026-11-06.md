# Windows Demo Package

## Current Main Integration

Selective port of the existing d120a8410/c5d37c4b5 packaging tools, not their
research gameplay, shader, static-CRT/Jolt build patches or mobile hosts.
`tools/native-demo-package.mjs` consumes complete successful Cargo JSONL and
requires one actual gl-native executable from this checkout, opt3,
debug-assertions off, non-test, native-jolt enabled. Matching generated rocket
authoring supplies mesh and atlas paths.

`tools/native-runtime-asset-inventory.mjs` selects actual cooked-v5 character
buffers, compiled material names, Earth day/night images, lab textures and
authored rocket mesh/atlas. Shared texture IDs deduplicate; case is preserved.
Four existing provenance/license files are included without inventing missing
redistribution rights. No source tree, developer cache, SDK or credentials are
copied. Every entry records size/SHA-256; an existing destination is refused.

PE normal/delay import parsing is bounded and rejects malformed metadata.
`windows-runtime-policy.mjs` distinguishes VC runtime, known system contracts
and unknown names. This does not inspect dynamically loaded DXC or establish
clean-machine dependency closure. Import inspection and optional static-CRT
rejection now happen BEFORE destination creation; copied EXE bytes must hash
match the inspected executable. Any later copy failure leaves no completed
manifest. Staging revision is explicitly not binary source attestation.

## Actual Build And Package

Built current gl-native with existing installed CMake/MSVC/libclang and scoped
`native/tools/native-toolchain.ps1` environment; no install or system change:

```powershell
cargo build --offline --release --manifest-path native/Cargo.toml --features native-jolt --bin gl-native --message-format=json-render-diagnostics
node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory>
node --test tests/native-demo-package.test.mjs tests/native-demo-package-staging.test.mjs tests/windows-pe-dependencies.test.mjs tests/windows-runtime-policy.test.mjs
```

Release build passed2m04s. Actual output:
`.air-agents/release-validation/windows-demo-main-20261106-v1/`.
21entries/80908536bytes (plus package-manifest.json); 16runtime assets and
four notices. GROUND.exe19306496bytes,
SHA2563aac70791156861809195edd2d56b376b307b46b804eebb100ac9e8143883caa.
Exact retained manifest: `docs/evidence/windows-demo-package-main-20261106.json`.
Cargo source root was main53262e07d with no native source modifications; tracked
packaging documentation edits correctly cause sourceDirty:true. No source
identity stronger than this observation is claimed.

Real import audit finds msvcp140.dll/vcruntime140.dll/vcruntime140_1.dll, no delay
imports or unclassified names. This is a dynamic-CRT build, not a standalone
dependency-complete installer. The optional --require-static-crt gate rejects
it; no unreviewed static-CRT build flags or research vendor patches were used.
No EXE submission, signing, Defender/driver change or store upload occurred.

## Acceptance Limits

Initial pure policy/parser tests21PASS; independent worker's five real-filesystem
staging tests PASS (closure/hash/manifest, no overwrite, malformed PE, invalid
build report, normal/delay VC rejection). Fixtures are metadata only and never
execute fake binaries. Runtime/game GPU/FPS/input/lifecycle and clean-machine
launch remain separate gates. publicationReady remains false, including in the
actual manifest. Rights for the astronaut/rocket and runtime DLL distribution
need explicit closure. Steam/VK Play/PlayStation readiness is not inferred.

Full bounded Node suite:3028total/2970PASS/58opt-inSKIP/0FAIL,71994.9392ms.
Serialized with Cargo; no GPU test/device or extra browser window used.
Actual native texture-demand tests with AIR_RESOURCE_ROOT set to the staged
package passed2/2 (141filtered,17.30s), covering world/lab/character-only/all/
world-only material families and no-IO demand. This is CPU decode from the
staged assets, not the release game's image or GPU acceptance.

No browser/shader/default change; this native tooling does not match the web
deployment path filter. Published web runtime remains7f84e1b8.

## Installed Directory Integrity Verifier

`tools/verify-native-demo-package.mjs` is a read-only checker for an already
staged `ground-windows-demo-staging` directory. It reuses
`native-runtime-asset-inventory.mjs::assetId` for asset path grammar, requires
`GROUND.exe` / `notices/<assets/...>` kinds, and refuses absolute, `..`,
backslash and reserved `package-manifest.json` entry paths before any payload
read. The complete allowlist is parsed under a1MiB manifest budget; linked or
reparse path components, inventory extras/omissions and size/SHA mismatches
fail closed. Reports keep `publicationReady:false`, retain staging
`sourceIdentity` (not binary attestation) and do not claim runtime, rights,
launch, install or store acceptance.

```powershell
node --test tests/verify-native-demo-package.test.mjs
node tools/verify-native-demo-package.mjs <staged-package-directory>
```

Synthetic Node checks cover exact inventory PASS, extras/omissions/hash FAIL,
symlink escape FAIL, escaping/oversized/`publicationReady:true` manifests FAIL
without reading sibling secrets. Retained package path
`.air-agents/release-validation/windows-demo-main-20261106-v1` is probed
read-only when present; this worktree host lacked that directory, so real
package re-verification remains an open environment gate (no launch attempted).
