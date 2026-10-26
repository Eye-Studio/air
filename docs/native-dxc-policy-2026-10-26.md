# Ordinary Native DX12 Compiler Policy

## Root Cause And Change

Pinned wgpu24 defaults to legacy FXC. Ordinary GpuRenderer used that default,
while explicit DXC GPU tests were already much faster. This was a real native
frontend configuration mismatch, not evidence that shared WGSL math must change.

`native/src/gfx/instance.rs` now prepares the ordinary InstanceDescriptor. Backend
selection, validation/debug flags, device features/limits and shader sources are
unchanged. Windows instances exposing DX12 prefer a complete dynamic DXC pair:
explicit AIR_DXC_DIRECTORY, then DLLs beside the executable, then matching-arch
installed Windows SDKs. A stale WindowsSdkDir hint falls through to the standard
ProgramFiles(x86)/Windows Kits/10/bin root. SDK versions sort as four numeric
components; incomplete/wrong-architecture/non-version directories are skipped.

`gfx/dxc_discovery.rs` is pure filesystem discovery: no environment mutation,
registry changes, installation, downloads or DLL loading. required_pair requires
an absolute directory and BOTH dxcompiler.dll and dxil.dll as files and returns
canonical paths. Coordinator replaced the worker's variable-length/padded
version comparator (inconsistent Eq/Ord) with an ordered fixed four-u32 tuple,
strict decimal components and supported-architecture admission.

Explicit WGPU_DX12_COMPILER=fxc/staticdxc remains honored. Explicit dxc/dynamicdxc
uses a supplied/discovered pair or retains system-loader DXC lookup, never a
policy-level quiet FXC override. Unknown compiler values and invalid explicit
AIR_DXC_DIRECTORY fail clearly. Static DXC still requires the backend to have
been built with its upstream feature; this patch does not enable that feature.
Without any complete auto-discovered pair, compatibility FXC remains with a
warning explaining the remedy. Vulkan-only and non-Windows descriptors bypass
Windows compiler discovery. No validation flag was disabled to obtain timings.

DLL existence proves selection only, NOT successful compiler loading. Actual
runtime load/pipeline/frame validation is separately recorded below. This patch
does NOT bundle DLLs; portable Windows distribution must still package suitable
DXC/validator binaries with upstream notices. SDK-free machines may still use
the slower fallback. There is no all-platform startup guarantee here.

## Executed Evidence

Pure discovery9tests + policy3tests (priorities, stale-root fallback, strict
override, explicit compilers, retained backend/validation flags, missing pairs).
Final full native123PASS/22ignored (`dxc-policy-full-tests.log`); all-target check
PASS (`dxc-policy-check.log`); BuildOnly PASS (`dxc-policy-build.log`).
Full Node1503total/1488PASS/15skip/0fail (`dxc-policy-node-final.log`).

`actorless_native_warmup_gpu` now calls the SAME instance policy, replacing its
independent AIR_DXC_DIRECTORY construction. With AIR_DXC_DIRECTORY and
WGPU_DX12_COMPILER unset, actual DX12 background warmup + production HDR frame
gate passes in22.48s. Both unused-actor demand variants remain finite/nonzero and
byte-identical, not a pixel comparison against FXC. Log:
`.air-agents/dxc-auto-warmup-gpu.log`.

Ordinary windowed DX12 app16032 starts with only WGPU_BACKEND=dx12 and scoped
diagnostic logging, no DXC override. HAL logs `Using DXC for shader compilation`;
process Modules confirms both DLLs loaded from installed SDK10.0.26100.0/x64.
Menu -> actual Rocket model/atlas/environment, all base/reflection rows ready,
no GPU validation errors/panic. Existing downlevel-capability warnings remain;
no feature/validation bypass was added. App returns to MENU and remains open,
windowed1280x800. Old Vulkan13324 was closed only from its observed menu.

Same RTX3060Ti / ordinary Rocket WorldDry readiness observations:

| Stage | Earlier FXC | Automatic DXC |
| --- | ---: | ---: |
| directPrepare | 29.97s | 2.18s |
| atmosphere | 18.73s | 1.49s |
| glassSolarLighting | 47.27s | 5.39s |
| specularSolarLighting | 45.26s | 5.03s |

Evidence image: `docs/evidence/native-dxc-policy-2026-10-26/rocket-auto-dxc.png`;
logs `.air-agents/dxc-auto-app.err.log`. Old FXC evidence and scope are in
`native-rocket-gameplay-2026-10-26.md`. These are observed stage readiness times,
not controlled cold-cache/clock benchmarks, GPU frame timings or universal
speedup guarantees. Heavy5s stages, texture decode6.35s and rigid load1.77s remain
open startup costs. Shared WGSL and pinned HAL/Naga fixes were not changed.

Cursor9fe7f78e delivered one allowed discovery file in162.933s/exit0/no scope
violations/retries; shell tests unavailable in its isolated run. Coordinator
reviewed/corrected discovery, implemented policy/integration and executed all
tests and actual runtime proof. No live worker or extra native instance remains.

## Next Gates

Common Rust attitude consumption by browser WASM, native shared flame/smoke,
authored stages/payload and complete Rocket ray/XR/public parity remain open.
Persistent compilation caching and remaining large-stage/texture startup costs
still need work; do not restart the already-rejected shader-splitting experiments
merely because FXC was slow. Original water/world/performance/menu gates remain
active. Browser menus, HTTPS15260 and dist were not replaced or reloaded; this
native-source milestone is not a website deployment or full-goal completion.
