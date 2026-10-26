# DX12 HLSL Struct Array Fix And Live Check

## Implementation

`native/src/gfx/renderer.rs` now uses wgpu's standard
`InstanceDescriptor::from_env_or_default()`. Default automatic backend selection
is retained. A process-local WGPU_BACKEND=dx12 and WGPU_DX12_COMPILER=dxc can
now verify the ordinary host instead of a separate test-only adapter path.
For dynamic DXC, SDK x64 directory was prepended to the child process PATH;
no machine/user environment or GPU runtime settings changed.

Live ordinary DX12 Orbit with HAL barrier patch5226762d exposed a separate Naga
24.0.0 HLSL codegen failure in glassPrepare: Unimplemented(write_value_type
Struct ... GlassStageLeg). Source: back/hlsl/storage.rs fixed-size array store
temporary declaration passed the array element's inner type to write_value_type,
which cannot name a struct. The local one-line patch uses write_type(module,base),
the existing named-type-aware writer. Scalars/vectors retain delegation to the
existing value-type writer; subsequent array sizing/store recursion is unchanged.

`native/Cargo.toml` pins the reproducible local naga24.0.0 override. Copied source
revision dc1e50e08cd4a5c8d6c3e8a180e93535d40bec4a retained in metadata; license
texts retained from the same wgpu project. Hash comparison against installed
crates.io source finds only storage.rs implementation changed, plus AIR-PATCH.md
and the license files. No shared WGSL, shader ABI, algorithm or quality reduction.

## Evidence

- Ordinary BuildOnly PASS after each dependency change; final build29.20s.
- Before Naga patch, real DX12 Orbit base ready, but glassPrepare fails HLSL
  translation before pipeline creation. Log native-dx12-window-stderr.log.
- After patch, actual window title identifies Dx12/RTX3060Ti; Orbit glass and
  specular stages all compile and publish `Shared Pro optional ready: Reflections`.
  No ERROR/Validation lines in native-dx12-hlsl-stderr.log. Actual image inspected
  after readiness: actor, Earth atmospheric limb, stars and glass tube/ribs visible.
  This is startup/visible-feature evidence, not exact visual equivalence to web.
- GlassPrepare5.828s, Expand1.131s, Lighting2.214s, Solar9.306s, Compose1.225s;
  SpecularPrepare.059s, Expand1.097s, Lighting2.088s, Solar8.960s, Compose.079s.
  Cold startup remains too slow; do not claim the user's one-second compiler
  requirement or whole-frame FPS target from the shown HUD74..91.
- New regular Windows `hlsl_storage_array_of_named_structs` validates WGSL,
  executes Naga HLSL generation for a nested array-of-struct storage write, and
  checks emitted compute source.69 regular native tests PASS,16 ignored;
  native-hlsl-regular-tests.log. Not a substitute for GPU pipeline execution.
- CheckOnly all native targets PASS20.67s; native-hlsl-all-targets-check.log.
- Actual seven-case cross-backend atmosphere HDR test re-executed with BOTH
  local patches: PASS28.59s; five exact cases, orbital cases max.001953125.
  Log atmosphere-hdr-cross-backend-hlsl.log. Native scene returned to menu
  during this check; no FPS measurement made under mixed GPU ownership.

All logs are local `.air-agents/` evidence. Actual UI inspected with Windows
Computer Use. Old native3828 closed from its menu; first30676 closed from menu
after failed HLSL acceptance; final3804/window151455824 is NOT a stable identity
contract: rediscover the live window before inputs. Final process3804 is left
in MENU, confirmed by image. Existing browser flight untouched, no new browser
tab/server or visible terminal window. Native launch remains windowed1280x800.

No new worker in this follow-up; coordinator traced the specific Naga failure
and implemented the narrow fix. Previous Planck review concerned HAL barriers,
not this separate codegen defect. No paid retry or invented delegation.

## Remaining Scope

Not native full-game parity: current menu still has only Lab/Orbit/Planet and
does not match the authored browser design. Lake/glass-of-water/rocket/native
mission, XR and other platform gates remain open. Orbital geometry/actor-contact
quality, compile latency, optional-stage checklist and complete visual parity
remain independent requirements. No web rebuild/deploy for native-only fixes.
Do not remove either vendor patch without their regression/runtime gates.
