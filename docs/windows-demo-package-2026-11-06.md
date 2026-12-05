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
and unknown names. Import inspection does not prove a dynamically loaded DXC
pair at runtime. Optional `--dxc-pair-dir <absolute-directory>` stages an
operator-supplied offline `dxcompiler.dll` + `dxil.dll` pair next to `GROUND.exe`
when both allowlisted names are present as regular non-symlink files, each
validated as Windows x64 DLL PE metadata with SHA-256 recorded in
`package-manifest.json`. The tool does not download, copy from an installed SDK,
auto-discover SDK paths, or mark redistribution cleared; omitting the flag
preserves the prior asset-only closure and `publicationReady:false`. Invalid,
partial, or wrong-architecture pairs fail before creating the output directory.

Import inspection and optional static-CRT
rejection now happen BEFORE destination creation; copied EXE bytes must hash
match the inspected executable. Any later copy failure leaves no completed
manifest. Staging revision is explicitly not binary source attestation.

## Actual Build And Package

Built current gl-native with existing installed CMake/MSVC/libclang and scoped
`native/tools/native-toolchain.ps1` environment; no install or system change:

```powershell
cargo build --offline --release --manifest-path native/Cargo.toml --features native-jolt --bin gl-native --message-format=json-render-diagnostics
node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory>
node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory> --dxc-pair-dir <absolute-offline-dxc-directory>
node --test tests/native-demo-package.test.mjs tests/native-demo-package-staging.test.mjs tests/windows-pe-dependencies.test.mjs tests/windows-runtime-policy.test.mjs
```

SDK-free packaging smoke (synthetic PE fixtures only; no Windows SDK or real
DXC binaries required):

```powershell
node --test tests/native-demo-package.test.mjs tests/native-demo-package-staging.test.mjs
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

## DXC pair staging runtime (2026-12-05, ecc9499b7)

Docs-only receipt for already-pushed packaging at `ecc9499b7`; no new build or
deploy in this worktree. Local QA: offline `cargo build --release` with
`native-jolt` for `gl-native` completed in 2m57s. Packaging with
`--orbit-jpeg-only` and an operator-supplied `--dxc-pair-dir` produced 28 hashed
entries totaling 115698985 bytes (including `package-manifest.json` DXC hashes);
`publicationReady` remained `false`. Inspected `GROUND.exe` SHA-256:
`270f32c1c46170d1f40cd4a0d3c615624f8970e9ac36022ea9d5b1b20a5e1954`.

Runtime on RTX 3060 Ti DX12 with ordinary `--scene=earth`: fresh process, no
`AIR_DXC_DIRECTORY`, `WGPU_DX12_COMPILER`, or `AIR_RESOURCE_ROOT`. OS module
inspection showed `dxcompiler.dll` and `dxil.dll` loaded from the exact staging
directory next to `GROUND.exe` (manifest-recorded hashes only; not redistribution
clearance). Shader checklist reported preview then canonical application at
3659.777 ms and 14135.409 ms. This verifies packaged discovery/load and
ordinary-earth warmup scheduling smoke, not clean-cache FPS, image parity, or
that packaging works without an operator-supplied pair.

A separate same fine Earth **offscreen synthetic** DX12 harness (driver cache
not controlled, not the JPEG+DXC demo package closure) completed numerical
acceptance with graph creation in 190.008 s under FXC vs 26.813 s under the
explicit Windows SDK DXC pair.
Per-stage bytecode compile there: directPrepare 58.344 s / 3.099 s and atmosphere
60.540 s / 4.726 s. Do **not** compare those fine-scene timings directly to
~14 s ordinary package checklist rows or infer a universal ~7× shipping compile
win. QA teardown reclaimed about 1.5 GiB; an existing user install was untouched.
VC runtime closure, store readiness, clean-machine launch, and visual gates
remain open.

## Orbit PNG derivatives (normal Windows package)

Default staging copies verified pins from
`native/release-assets/orbit-world-texture-derivatives/` into package
`assets/orbit-world-texture-derivatives/`. Use `--orbit-jpeg-only` for the legacy
JPEG-only closure, or `--orbit-derivatives-dir <absolute-export-dir>` to stage
from a verified QA export instead of the pinned tree. See
`docs/orbit-windows-demo-png-package-2026-11-29.md`.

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
# Windows BMNG QA Checkpoint (2026-12-03)

The single-layer BMNG QA branch built a clean optimized `native-jolt`
Windows binary from `276c2a0ab`. The staging package contained 29 hashed
entries (109,716,409 bytes), including the overview manifest and four JPEGs
but not the full indexed pyramid. Every entry was independently rehashed.
`GROUND.exe` SHA-256:
`1112d0176aec4290ab42a3bde068dcfe90fa0acfb91eda8787226426039c7add`.

The relocated binary opened Earth with an external read-only BMNG root.
On the RTX 3060 Ti Vulkan host, the base graph and Reflections published,
and two subsequent 120-frame samples were recorded at 640x400, Ray mode.
Direct medians were 2.77 and 3.21 ms; specular medians were 1.31 and 1.29 ms.
This was a launch/readiness smoke run, not a clean-cache cold-start benchmark,
visual streaming proof, or a full install/performance gate. Native HDR
publication with real indexed tiles passed separately on Vulkan and DX12.
Only the QA process was closed. Nothing was deployed or submitted to stores.
