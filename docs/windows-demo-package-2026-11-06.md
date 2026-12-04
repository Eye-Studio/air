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


## Orbit PNG derivatives (normal Windows package)

Default staging copies verified pins from
`native/release-assets/orbit-world-texture-derivatives/` into package
`assets/orbit-world-texture-derivatives/`. Use `--orbit-jpeg-only` for the legacy
JPEG-only closure, or `--orbit-derivatives-dir <absolute-export-dir>` to stage
from a verified QA export instead of the pinned tree. See
`docs/orbit-windows-demo-png-package-2026-11-29.md`.

## Packaged Rocket Startup QA (revision bd57943)

Bounded verification batch for an optimized release `native-jolt` build at source
revision `bd57943`. Staging produced **24** packaged files totaling **109 485 696**
bytes; every `package-manifest.json` entry size and SHA-256 matched copied bytes.
**29** Node packaging and PE/import-policy tests passed (demo package, staging,
runtime-asset inventory, Windows PE dependencies, runtime policy, Orbit derivative
package helpers).

Runtime gate (single local session, not publication): launch packaged `GROUND.exe`
with `--scene rocket` from an unrelated working directory, without
`AIR_RESOURCE_ROOT` or other asset overrides, on an RTX 3060 Ti with opt-in
`AIR_NATIVE_LAUNCH_TIMING=1`. Markers are first successful encode +
`queue.submit` + window `present` from `begin_scene_load`, not shader-ready HUD,
loading overlay clear, or monitor scanout.

| Backend | Preview present | Canonical present | Notes |
| --- | --- | --- | --- |
| DX12 | 1.548 s | 11.000 s | Progressive preview observed before canonical |
| Vulkan | — | 9.843 s | No preview present on this run |

Both backends loaded packaged Orbit PNG derivative manifest pins (ground/night hits);
this is pin/manifest acceptance from the staged tree, not ABBA/FPS or a visual
image gate. PE import audit on the staged executable still lists dynamic CRT
`msvcp140.dll`, `vcruntime140.dll`, and `vcruntime140_1.dll`. Dynamically loaded
DXC/validator pairs are not bundled; clean-machine install, redistribution rights,
store readiness, signing, and publish were **not** verified. `publicationReady`
remains **false** in the manifest policy.

## Acceptance Limits

Initial pure policy/parser tests21PASS; independent worker's five real-filesystem
staging tests PASS (closure/hash/manifest, no overwrite, malformed PE, invalid
build report, normal/delay VC rejection). Fixtures are metadata only and never
execute fake binaries. Runtime/game GPU/FPS/input/lifecycle and clean-machine
launch remain separate gates. publicationReady remains false, including in the
actual manifest. Rights for the astronaut/rocket and runtime DLL distribution
need explicit closure. Steam/VK Play/PlayStation readiness is not inferred.

Revision **bd57943** adds the table above: one Rocket startup timing session per
backend plus full manifest hash closure at the larger default Orbit-PNG-inclusive
package size. It does not replace broader GPU gameplay, input, lifecycle, or
installed-package acceptance.

Full bounded Node suite:3028total/2970PASS/58opt-inSKIP/0FAIL,71994.9392ms.
Serialized with Cargo; no GPU test/device or extra browser window used.
Actual native texture-demand tests with AIR_RESOURCE_ROOT set to the staged
package passed2/2 (141filtered,17.30s), covering world/lab/character-only/all/
world-only material families and no-IO demand. This is CPU decode from the
staged assets, not the release game's image or GPU acceptance.

No browser/shader/default change; this native tooling does not match the web
deployment path filter. Published web runtime remains7f84e1b8.
