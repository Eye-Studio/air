# Native Atmosphere Units

## Root Cause And Fix

The shared `ray-atmosphere.js` and `ray-sky.js` multiply the physical body
atmosphere thickness by `u.atmosphereColor.x`. That packed value is dimensionless:
the browser's authored100% slider is parsed to1 by `engine/settings-registry.js`.
Native `FrameState::default` incorrectly used100000, producing a1e10m shell.
The sparse integration then sampled far outside the useful atmospheric density,
reproducing the black surface sky. This was a host-data bug, not missing WGSL.

`native/src/gfx/uniforms.rs` now documents the units and defaults to1. No shader,
material, lighting approximation, sky background or render-pass changes were made.
The body still owns the physical atmosphere thickness. The packing ABI is unchanged.

`native/tools/atmosphere-settings-reference.mjs` reads the real HTML default and
executes the production browser settings parser in Node. The native unit test
compares that result with the default and Lab->Planet transition. Existing frozen
packer tests continue to check exact slot contents; no historical fixture changed.

## Actual Evidence

`native/src/gfx/atmosphere_gpu_tests.rs` executes the real WorldDry ProFrameGraph,
native uniform packer, scene bindings, primary trace, sky, atmosphere and output.
No CPU/fake atmosphere is substituted.13x9 clear-sky/limb views, minimal textures,
no props/actor/clouds, atmosphere-on/off, old100000 negative control, finite primary/
scene/focus data and A/B/A repeated outputs are explicit gates.

Vulkan RTX3060Ti PASS: surface mean RGB[1.0499153,1.4637587,2.3214142], off and old
value[0,0,0]; maximum radiance difference4.867188. Repeated A is bit-identical.
400km limb mean RGB[0.4023646,0.6489967,1.0067108], off[0.10503055;3]; maximum
on/off difference8.453125. All three orbital variants have22 primary hits and
center primary[0,0,0,-1]. These are HDR values, not display colors or FPS.

DX12 with explicit SDK DXC: surface values exactly match Vulkan, but the orbital
final image is all zero for on/off/legacy. The strict test FAILS at the limb gate.
Primary data remain finite with22hits and the same center miss as Vulkan. Root
cause is not isolated; investigate downstream frame stages/ownership before
changing the shared physical model. This is not full DX12 acceptance, and the
test was not weakened or skipped internally to hide the failure. Older DX12
repeatability and default-FXC issues remain separate open gates.

Reproduction (PowerShell, restore environment after each run):

```powershell
$env:AIR_GPU_BACKEND='vulkan'
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_planet_atmosphere_gpu -- --ignored --nocapture
# DX12 additionally sets AIR_DXC_DIRECTORY to the installed SDK x64 directory.
```

Ordinary feature-on native suite55PASS/8GPU ignored; feature-off43PASS/8ignored.
Final test source compiles in both
actual Vulkan and DX12 runs. Naga/build checks are not GPU evidence by themselves.

Actual windowed Vulkan Planet now shows blue atmosphere instead of black sky,
including blue sky reflection in nearby spheres. Actor/Jolt remain present,3889
steps observed, menu exit PASS.1280x800/pixelScale2/FOV120/exposure1, HUD79FPS is
an observation only, not a paired performance benchmark. Textures6.04s, atmosphere
pipeline133.3ms warm observation. No ERROR/panic/device-loss log entries. Window
PID30136/id33032306 left MENU; logs native-atmosphere-stderr.log. Old27556 closed
intentionally for relink. No extra browser tabs or active scene GPU jobs remain.

## Remaining Scope

Sunset/refraction/ground illumination quality, clouds, orbit gameplay, all native
scene/settings parity and whole-project performance remain unproven. Apparent
elliptic/clipped props require narrower-FOV/occlusion isolation, not a guessed
physics adjustment. The full platform-parity goal remains active and incomplete.

Cursor fixture worker96418bf2 completed219.618s/exit0/one allowed file/no violations.
Coordinator reviewed/integrated, added native-default/primary-readback guards and
ran actual GPU/ordinary-window acceptance. No paid automatic retry.

## Live Native Thickness Setting

`Settings::atmosphere_thickness` stores the same multiplier, default1. The native
settings UI exposes10..200% like the browser; only the UI converts percent/100.
`FrameState::apply_atmosphere_settings` maps enable/density/thickness together and
is called by the actual renderer after scene defaults. Tests compare both settings
and frame defaults against the production browser parser and exercise scales
.1/.5/1/2 through Lab->Planet and disabled Lab settings.56feature-on tests pass.
This does not establish parity for every other native setting/localization.

Actual Vulkan window verified10%->200%->100% by slider and numeric entry, without
shader recompilation or scene restart. Planet/actor/Jolt remain active; no GPU
errors in log. HUD74..76 is an observation only. New PID11104/window56100916 left
MENU with100% restored; log native-atmosphere-settings-stderr.log. Old30136 was
closed intentionally for relink. Shared shader source and ABI are unchanged.
