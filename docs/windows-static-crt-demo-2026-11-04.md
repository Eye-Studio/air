# Windows Demo: Static VC Runtime Artifact

## Subsequent Runtime Blocker

The staged EXE was quarantined by Defender on November 4 at 23:49 +03;
the package is now incomplete and the attempted launch failed. Detection is
not confirmed as a false positive. No bypass or protection change was made.
See `docs/windows-dxc-header-policy-2026-11-05.md` for the exact event/hash and
the separate source-level DXC validation work. Results below are historical
build and static-inspection evidence, not current runtime acceptance.

## Actual Result

Final optimized/native-Jolt Windows x64 build completed2m29s. Staged at
`.air-agents/release-validation/windows-demo-static-crt-20261104-v1/`:
21files/81320184bytes before package-manifest.json, GROUND.exe19718144bytes,
SHA256 `15cbf88f09c605f27182b7902662be88ae3042108e673b7c3c80b333a09e6ae3`.
Retained exact manifest: `docs/evidence/windows-static-crt-package-20261104.json`.
Staging ran with `--require-static-crt`, not only a requested compiler flag.

The prior accepted package EXE imported MSVCP140.dll,VCRUNTIME140.dll and
VCRUNTIME140_1.dll. Both the new bounded PE parser and independent Microsoft
dumpbin14.44.35228 inspection find NONE of those imports in the new EXE.
Delay-import table is empty; all16deduplicated names classify as OS contracts,
with no unclassified imports. Classification is NOT clean-machine availability.
No system DLL was copied, downloaded or installed to obtain this result.

## Implementation And Found Defects

- `tools/build-windows-demo.mjs`: locked/offline release/Jolt, explicit
  x86_64-pc-windows-msvc target so crt-static does not affect host proc macros.
  Two compiler jobs, process-local tool environment, new output only. Rejects
  inherited runtime flags including case-folded HOST/TARGET variants, removes
  foreign CMake/bindgen overrides, validates developer headers/tools early.
- Jolt build.rs uses Cargo crt-static for both cc/CMake settings and
  USE_STATIC_MSVC_RUNTIME_LIBRARY; shared game C++ bridge uses cc-rs's same
  target feature. No physics implementation was disabled.
- JoltC CMake evaluated MSVC BEFORE project() enabled its compiler: requested
  static runtime silently becameOFF and -MD overrode -MT. Moved option/property
  setup after project and before target creation. Actual final CMake cacheON,
  JoltC compile flags end-MT, final executable links.
- Cargo previously did not watch the vendored CMake/C++ inputs. Added
  rerun-if-changed=JoltC; no broad cargo clean or cache deletion to mask the bug.
- `tools/windows-pe-dependencies.mjs` safely reads normal/delay names without
  executing binaries. Bounded sections/RVAs/tables/strings; unsupported or
  malformed images fail closed. `windows-runtime-policy.mjs` classifies names,
  including debug VC runtimes, but never copies unknown/system DLLs.
- `tools/native-demo-package.mjs` inspects the EXACT copied executable bytes
  that it hashes into the manifest. Its optional static-CRT gate rejects VC
  imports. Unknown libraries and dynamic loads remain explicit open gates.
- Neutral `native-runtime-asset-inventory.mjs` preserves prior exported API;
  Android/iOS staging no longer transitively imports Windows PE/policy tools.

Failed attempts retained locally, not re-labelled successes: v1bindgen could
not findstdint.h; v2fixed explicit MSVC14.44/SDK26100headers but linked against
Jolt objects ending-MD; v3showed stale Cargo CMake dependency tracking; v4fixed
both actual runtime flags and tracking, then completed. Current builder's final
early header/tool checks were tightened after that successful command; they do
not change the verified final binary. Initial full suite caught one over-specific
old EHsc-only source assertion; updated it to retain target guard/isolation
while allowing the new CRT setup. Final3395tests/3340PASS/55skip/0fail59825.9742ms;
focused39passed292.2144ms. All21staged file sizes/hashes independently rechecked.

Ramanujan owned PE parser/tests, independent bounded review and inventory
extraction. Found environment alias/debug-DLL gaps; fixes tested. Coordinator
owned builder/Jolt fixes/stager/policy, actual compilation and import validation.
No paid Cursor retry under the provider breaker. No extra terminal windows,
game windows, server restart, settings changes or old process termination.

## Reproduce And Remaining Gates

Use a configured x64 MSVC developer terminal with cmake/ninja on PATH,
LIBCLANG_PATH pointing at installed host libclang, and INCLUDE containing the
matching MSVC/Windows SDK headers. The builder checks forstdint.h,vcruntime.h,
corecrt.h rather than discovering arbitrary headers from another VS install.
On a fresh checkout fetch locked dependencies first; the build itself is offline.

```powershell
cargo fetch --locked --manifest-path native/Cargo.toml
node tools/build-windows-demo.mjs .air-agents/my-demo-build
node tools/native-demo-package.mjs .air-agents/my-demo-build/cargo-report.jsonl .air-agents/my-demo-package --require-static-crt
```

No new game was launched, no clean machine/store install tested. Existing native
window remains untouched. Dynamic DXC/compiler pair, GPU driver/backend support,
redistribution rights, notices, native/browser parity, signatures, store accounts
and actual Steam/VK/PlayStation delivery remainOPEN. PublicationReady staysfalse.
Manifest HEAD is staging HEAD, not embedded binary-source attestation; source was
dirty while staging. Static import absence is not a runtime or performance claim.
Earth GPU performance and the full original goal remain active/incomplete.

References: [Rust CRT linkage](https://doc.rust-lang.org/reference/linkage.html#static-and-dynamic-c-runtimes),
[Microsoft runtime modes](https://learn.microsoft.com/en-us/cpp/build/reference/md-mt-ld-use-run-time-library).
