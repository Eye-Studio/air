# Windows DXC Header Policy

## Implementation

`native/src/gfx/dxc_discovery.rs` screens both members of each DXC pair with
bounded std-only reads/seeks, without loading a library. x64, ARM64 and x86
require matching COFF machine and PE optional-header magic, DLL flags, valid
DOS/PE signatures and a complete declared optional header. PE offsets are
limited to 1 MiB and optional headers to 4096 bytes.

A partial, malformed or wrong-architecture exe-sibling pair is an error, not
permission to borrow a developer SDK. Absent package files permit SDK search;
invalid SDK candidates are skipped and later roots remain eligible. Compiler
and validator are never combined from different directories. Explicit
AIR_DXC_DIRECTORY remains strict.

`native/src/gfx/instance.rs` propagates discovery errors before selecting a
compiler. Explicit `staticdxc` returns an actionable error: this Cargo build
does not enable wgpu's static DXC feature, whose HAL branch could panic.
Explicit FXC and system-loader dynamic DXC policies are unchanged, as are
backend selection and all shared game/shader sources.

## Verification

Ampere implemented the discovery module and ran its 14 isolated Rust tests.
Coordinator reviewed it, integrated the caller and ran:

```text
cargo test --offline --manifest-path native/Cargo.toml --lib gfx:: --target-dir C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017
```

Result: 53 passed, 0 failed, 24 ignored GPU tests, 105 filtered. Includes
synthetic malformed headers in either member, mixed architectures, truncation,
limits, partial package errors and later SDK roots. Ampere independently
reviewed the caller diff without findings. No DLL was loaded by these checks.
Header screening is NOT signature, safety, dependency or version validation.
Actual DX12 pipelines, clean-machine startup and performance remain open.
Full `npm test`: 3395 tests, 3340 passed, 55 skipped, 0 failed;
58990.8189 ms. `git diff --check` passed. These are CPU/source checks, not
proof of a render change or security clearance.

## Independent Windows Release Blocker

On November 4 at 23:48:48 +03, Defender detected the previously staged static
CRT `GROUND.exe` as `Trojan:Win32/Bearfoos.A!ml`; event 1117 records successful
quarantine at 23:49:11. The CUA launch returned ShellExecuteW error 5. The staged
EXE is now missing, so the previous package receipt describes a historical
build/hash check, NOT a currently complete or runnable package.

Affected SHA-256:
`15cbf88f09c605f27182b7902662be88ae3042108e673b7c3c80b333a09e6ae3`.
Definition version: 1.463.125.0. A false positive is not established. No restore,
exclusion, allowlisting, protection change, alternate launch or upload occurred.
Permission to submit the exact binary to Microsoft is pending separately.
The DXC source changes above do not clear or bypass this security decision.
