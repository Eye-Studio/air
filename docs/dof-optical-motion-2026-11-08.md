# Optical Surface Motion And Focus Bridge

## Implementation

`shaders/webgpu/optical-primary-motion.mjs` extends the optional full-BVH,
stored-lens primary without changing its four geometry/material outputs.
Original nearest-triangle ID/barycentrics interpolate the previous indexed
pose from `engine/character/previous-geometry.mjs`. The 64-byte header records
topology/counts/offsets/generation; it is validation metadata, not proof that
the caller supplied the right presented pose or render origin. Both poses
and previous camera must be expressed in the CURRENT render origin.

The full astronaut has 65,691 vertices and 94,800 triangles. Previous packet
is 1,925,956 bytes; the per-pose upload prefix is 788,356 bytes. No second
mesh traversal is needed for correspondence. Previous geometry is group3/b2:
group0/b18 belongs to global relief and MUST remain intact. Enabled history
requires consecutive presented generations via `engine/render/optical-motion-frame.mjs`.
Static world/sphere correspondence is explicit policy, not assumed for every hit.

Motion RGBA16F is `[velocityPixels.xy, correspondenceValid, reactive]`, 8B/pixel.
Project BOTH current and previous surface points: subtracting previous UV from
the current optical pixel incorrectly turns lens jitter into huge motion.
Sky projection excludes translation. Reject nonpositive forward depth BEFORE
projection; an X-coordinate sentinel wrongly rejects legitimate near-aperture
points outside the pinhole FOV. Out-of-history UV retains valid velocity but
marks the sample reactive. Valid correspondence is NOT visibility/occlusion,
radiance, CoC-footprint or complete temporal-history acceptance.

`shaders/webgpu/optical-focus-motion.mjs` reads this explicit motion plane,
preserving canonical focus CoC/log-depth and emitting a separate RGBA8 reactive
mask (4B/pixel). It never interprets ray Hit2 roughness/emission as raster
motion. This is an opt-in factory: ordinary RHI/resources/defaults are unchanged.

## Reproducible Evidence

`docs/evidence/optical-motion-20261108/index.json` pins 94 focus artifacts,
89 primary artifacts, 27 source snapshots and seven native receipts. Tests:

```text
node --test tests/character-previous-geometry.test.mjs tests/optical-primary-motion.test.mjs tests/optical-focus-motion.test.mjs tests/optical-motion-evidence.test.mjs
```

21 focused tests pass; full Node suite: 4,778 pass, 38 skip, zero failures
(101.3s, terminal exit0). Independent read-only review found no blocker within
the optional correspondence scope. Hidden Dawn/D3D12 executes nine 96x64 primary and focus cases:
static, animated, camera translation, camera roll, bad topology, bad generation,
generation gap, disabled and wrong-lens negative control. Four primary outputs
remain byte-exact across policies. Independent indexed-mesh/camera reference
has 256 selected rows, including 128 actor rows. Maximum component error in
translation is .023683 pixels and roll .011823; every row fits ONE F16 storage
step plus .002px F32 projection tolerance. Do not claim a universal .01px bound.

Static valid velocity is below .000073px. Six near-aperture points are genuinely
unprojectable and remain reactive. Animation moves all 371 actor pixels;
nonactor motion stays zero. Bad topology/generation rejects those actor pixels,
not the rest of the frame. Gap/disabled rejects all history. Wrong-lens control
produces motion above 7,535px and fails the static invariant.

Focus preserves all CoC/depth words exactly and copies the explicit vector and
mask for every pixel. Legacy material-as-motion falsely moves all 371 static
actor pixels; the new path does not. First focus fixture readback was INVALID:
RGBA8 row stride 384 was not 256-aligned. Successor uses 512-byte copy rows,
strips padding and checks per-dispatch GPU validation scopes; no assertion was
waived. Native exporter validates six modules across Lab/world/relief via Naga,
not native GPU execution. No FPS measurement is inferred from tool wall time.

## Open Acceptance

User's rotated sphere/shadow duplicate screenshot remains a real OPEN bug.
This closes a prerequisite for budgeted sparse optical reconstruction, not
its implementation, full temporal visibility, glass/water reactivity, image
quality, ordinary activation, native runtime, XR or performance. The prior
complete-HDR batch performance rejection still stands. No deployment here;
published runtime remains 89c527150. Next: bounded accumulation with real
depth/disocclusion and CoC support gates, tested against the overlapping-scene
reference and frame budget before ordinary integration. Do not raise whole
scene sample counts or repeatedly retry the rejected batch configuration.
