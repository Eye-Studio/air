# Native Orbit Global Relief Integration

## Production Route

`renderer.rs::load_scene_with_actors` selects `WorldDryRelief` only for Orbit.
The embedded default packet is admitted against the authored scene body radius;
new scene buffers are prepared before replacing the active renderer cohort.
`SceneBuffers::new_with_global_relief` retains an immutable GPU snapshot and
packet. Normal frame uploads never overwrite the global field. Scene switches
replace the owner instead of attaching this storage to Lab or Earth.

The shared assembler emits `world-dry-relief` using `globalRelief: true` and
`reliefSourceCapability: 'overview-v1'`. The separate generated global-capability
table preserves the original three-boolean profile ABI. SceneRequirements and
metadata reject undeclared/malformed global relief; a global owner also requires
world geometry. Binding18 is appended only to relief-capable layouts/groups.
ProTrace, all four transport families and atomic image passes use matching scene
layouts. Their view snapshot carries the same scene bind group; there is no
primary-only or native-specific alternative relief formula.

Existing Full/Lab/WorldDry/WorldWater source parameters remain unchanged. The
assembler regression compares every generated graph and atomic against the
shared builder. For the new overview profile only, repeated blank lines left by
different module registration order are ignored; all other bytes still match.
Primary-sky and medium-layout regressions include the new capability explicitly.

## GPU And Window Evidence

`orbit_relief_gpu_tests.rs::native_orbit_relief_trace_gpu` executes the actual
ProTracePass with the real embedded 2160x1080 packet and production binding18.
Poisoned 1x1 G-buffers prove writes. Two radial fixtures compare hit distances
against packet heights with a predeclared 20m gate; the outward fixture must
miss. Normal length/direction and body/material identity are checked. Missing
packet and relief-to-legacy-profile mismatch reject before encoding.

Actual RTX3060Ti results, both Vulkan621.14 and DX12 driver32.0.16.2114:

| Fixture | Packet Oracle | GPU Distance |
| --- | --- | --- |
| North pole, 200km altitude | 204215.8m | 204215.67m |
| Equator, 100km altitude | 104931.02m | 104931.016m |
| Outward | miss | -1 sentinel |

Vulkan test 1.78s; DX12 test 3.38s. DX12 uses ordinary DXC pair policy, no legacy
fallback. Vulkan reports unavailable optional Khronos validation layer; wgpu
error scopes still pass. DX12 reports an indirect first-instance downlevel
capability warning unrelated to this direct compute dispatch. Raw logs retained
under `docs/evidence/native-orbit-relief-20261106/`.

Ordinary windowed native EXE SHA256
`980f24650d7fcf5e9ba58d81a44b79604b94783495e26d89be3b90686971c4ce`:
entered Orbit from its menu on Vulkan, base and demanded reflections became
ready, inspected astronaut/tube/atmosphere/starfield image, returned to menu and
entered Lab successfully with its original profile. Lab image and all shader
rows inspected. The owned window/process was closed before offscreen GPU tests.
This is not a terrain-detail screenshot or a verified whole-planet flight.

## Cost And Open Gates

Final checks: full Node suite3051 passed/38 skipped/0 failed (94.153s);
native-jolt offline all-targets check passed (5.50s); full native library suite
207 passed/28 ignored/0 failed (18.78s). The ignored GPU test above was
explicitly executed separately on each backend. These checks do not validate secondary-ray
numerical agreement or imply all ignored GPU tests ran.

This is capability parity progress, NOT a performance acceptance or web fix.
The initial ordinary 640x400 Orbit view shows roughly 19ms in Glass after all
reflection stages become ready; later free-camera directions show 12-14ms.
Trace is about 0.3-0.5ms in these particular views, and character CPU preparation
is around 6ms. Do not sum medians, infer browser/M4 FPS, or call the changed view
an A/B benchmark. No old-profile same-view baseline was collected here.

Orbit first startup took approximately 75s through all demanded reflections;
individual Glass solar lighting16.24s and Specular solar lighting13.98s remain
too slow. The initial gray fallback is not final readiness. Hardware performance
counters remain unconfirmed by the user; no Nsight/security settings changed.

Earth/Lake/Rocket global terrain activation still requires one world-generation
transaction with CPU/Jolt collision and scene props. High-resolution relief,
photographic tile parity, Metal/mobile, comprehensive grazing intersections,
secondary-ray numerical oracles and whole-frame performance remain open.
Native-only integration does not publish a changed browser runtime.
