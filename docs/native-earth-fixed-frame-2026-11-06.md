# Fixed Earth Scene Coverage

The existing full Orbit fixture now shares one `run_fixed_frame` owner with
`native_earth_fixed_frame_gpu`. No second renderer or settings formula.
`ShaderProfile::for_scene` extracts the exact existing ordinary selection;
renderer and fixture both call it. Three CPU tests cover all five default scenes,
custom line-count fallback and water/lab/orbit priority without activating any
new world data in production.

Earth replay uses the real authored Planet scene, Jolt player snapshot,
follow-player camera, local DEM packet, textures and astronaut pose/shadow BVH.
It populates actual primitive counts and uses the production f64 surface-rebase
owner before each graph encode, including continuous reheat. Sphere physics is
not advanced: this is a fixed authored fixture, not an ordinary moving-frame
capture. Production profile remains WorldDry with NO global-relief binding18.
Orbit remains WorldDryRelief; no physics/collider/terrain policy changed.

## Actual GPU Gates

Each of20checked draws poisons all primary buffers and output, then requires
finite values and byte identity against its own first frame.16draws are timed
after the existing continuous16-frame reheats; other work is outside timestamps.
Coverage must include >100authored sphere pixels and >100positive-hit box pixels,
not only declared counts or empty sky. Ground must have no ring pixels.

RTX3060Ti Vulkan621.14 and DX12/DXC32.0.16.2114 both pass:

-31authored spheres/13boxes;32122sphere pixels/49659box pixels;0ring pixels.
-Anchored local DEM SHA256
  `4c9caa13b2bd453b675e59a4e879079737847bb9e7c01c510f56ae39a480fad5`.
-Vulkan fixed HDR `ec2d5ec45cec63d5882439bfe2436b208aa2ee3486d877b7c74f9d18e7cbe4ea`.
-DX12 fixed HDR `f4212400615096041bea5f397dd40bb89f55e150964f1c7fe06a06d4425a3ce4`.
-Separate fixed-graph medians5.650432ms/6.482816ms are attribution only;
  DX12 has an11.8ms outlier. No A/B or foreground/cross-backend FPS claim.
-Orbit regression retains all prior primary/HDR/input hashes and249639ring
  pixels. Its17.022464ms median is not a new optimization result.

Raw logs under `docs/evidence/native-earth-fixed-frame-20261106/`. Optional
Vulkan-layer and DX12 downlevel warnings remain visible. No GPU scope failures.
All owned GPU tests exited; no browser/desktop window opened in this checkpoint.

Full native library212passed/30ignored/0failed18.50s; native-jolt all-targets
check2.54sPASS; targeted Node profile/demand/medium tests8PASS. No new full Node
suite, web build/deploy, ordinary-window or mobile/Metal acceptance.

## What This Does Not Prove

This native Earth view is NOT the expensive browser single-point-v3/pair-v4
planet workload. It contains local authored DEM, not the browser's detailed
global/fine/point source and imagery ownership. The medians cannot clear the
browser regression or prove which browser subsystem causes it. Do not enable
global height geometry over the old ground collider to imitate that workload.

Browser Computer Use stopped because it could not determine the URL confidently.
No retry, alternative browser automation or security-policy bypass was used.
Next performance evidence must come from approved browser access or authentic
retained browser workload/resources with explicit parity gates, not repeated
unchanged native-only tests. Original goal remains active and uncompleted.
