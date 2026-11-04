# Windows Demo Package Rehearsal

## Implemented

`tools/native-demo-package.mjs` stages the actual optimized Cargo game artifact,
not a guessed `target/debug` EXE. A complete successful JSONL build report must
identify exactly one gl-native binary in this checkout, release opt-level3,
debug_assertions=false, test=false, native-jolt, and its matching build-script
output. The input must be x64 PE32+. Debug, incomplete, foreign, no-Jolt or
ambiguous reports reject. This is validation of a Cargo report, not cryptographic
binary-to-source attestation; the manifest explicitly labels HEAD as staging HEAD.

The allowlist is the current native runtime reader closure: two world JPEGs,
two Lab textures, cooked character manifest and its six referenced buffers,
three deduplicated authored character maps, and rocket mesh/atlas paths from
the matching generated mission JSON. Sixteen assets total. No source FBX, test
reference poses, raw arbitrary material URI, source tree, credentials, caches,
SDK or third-party executable is recursively copied. Existing asset provenance
and two font license texts are copied into notices, not declared full clearance.
All output files have sizes/SHA256. Missing/nonregular/escaping sources reject.
Existing destination directories reject; no merge, overwrite or deletion.

```powershell
# Initialize the existing native toolchain first; no SDK installation implied.
cargo build --offline --release --manifest-path native/Cargo.toml --bin gl-native --features native-jolt --message-format=json > cargo-report.jsonl
node tools/native-demo-package.mjs cargo-report.jsonl <new-output-directory>
node --test tests/native-demo-package.test.mjs
```

Actual release build completed in 2m13s. Local ignored staging:
`.air-agents/release-validation/windows-demo-package-20261104-v1/`.
21 files / 80907000 bytes before package-manifest.json. GROUND.exe19304960B,
SHA256 `fc14106b9714851db8eeb293db5cb2535f4cfac15aa0b59c454cc42af060a9c3`.
Manifest retained in `docs/evidence/native-demo-package-20261104.json`.
No ZIP/binary/assets were added to Git or uploaded to a store/public site.

Five focused tests pass for exact closure/deduplication/case, unsafe IDs,
release artifact matching/rejection and PE bounds/architecture. Full Node suite
after terminal Cargo:3110 total/3059 PASS/51 opt-in skips/0fail,66675.7881ms.
The build used the already-installed native toolchain/CMake/libclang; no installer
or driver/security/runtime setting changed. One narrow read-only Codex worker
audited the independent production reader closure and was closed afterward.

## Actual Runtime Observation

Launched the staged GROUND.exe via Computer Use, in an ordinary1282x832 window
on the existing RTX3060Ti/Vulkan host. Menu appeared; Lab loaded the astronaut,
floor/materials, reflected spheres/lights and shadows. The checklist showed
textures236.1ms, character127.2ms and all visible direct/Specular stage entries OK.
These are displayed compilation/load durations, NOT GPU pass execution costs.
One observed HUD showed119FPS; no sustained, percentile or clean-machine
performance claim. Returned to menu and selected Rocket: actual rocket mesh/
atlas/world appeared, textures2.61s/rocket210.3ms and direct/glass/Specular
checklists OK, HUD146FPS at rest. Launch/separation/orbit were not tested; the
visible UI explicitly says separation unavailable. Returned to menu. One snapshot
temporarily failed; the same PID12132/window242943882 remained live, and a fresh
observation confirmed menu without restarting or duplicating the app.

No source checkout fallback exists in this release build, so package asset loads
cannot silently use CARGO_MANIFEST_DIR. The host still has installed developer
runtime libraries. There was no persistent console/GPU-error log capture from
the UI-launched process, so visible checklist success is not an error-log audit.
Native menu still differs from the web/Figma menu; the five-scene native menu
does not provide the water-glass scene. These remain feature-parity gaps.

## Open Publication Gates

The generated manifest deliberately keeps `publicationReady:false`. Do not
remove that flag because staging/build/menu succeeds.

- Actual dumpbin import inventory is retained in
  `docs/evidence/native-demo-dependencies-20261104.txt`. Non-OS VC dependencies
  include MSVCP140.dll, VCRUNTIME140.dll and VCRUNTIME140_1.dll. Decide and verify
  the approved VC redistributable route; no arbitrary system DLL copies.
- DXC is dynamically discovered and absent from the static import list. A DX12
  package still needs an approved dxcompiler.dll+dxil.dll pair; Vulkan startup on
  this host does not close DX12 packaging. No vendor DLL redistributed here.
- Rocket README explicitly has no supplied redistribution license. Astronaut,
  Lab, Rust dependencies and other asset/code notices need consolidated clearance.
  Provenance or a user-provided ZIP alone is not that clearance.
- Clean-machine install, all-scene visual/input/lifecycle tests, missing-network
  behavior, audio, sustained performance, signing, store IDs/owner approvals and
  actual Steam/VK delivery remain OPEN. Android/iOS/VR/PlayStation readiness is
  not established by this Windows package.

Keep the original goal/performance/native-parity gates intact. This is a real
local release-artifact rehearsal, not a claimed finished store demo.
