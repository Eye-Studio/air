# Bounded Optical Transport Reactivity

## Shared Layers And Method

`engine/render/optical-reactive-plan.mjs` plans current-image rejection support
in F64. `shaders/webgpu/optical-reactive-support.mjs` generates three small WGSL
modules. `rhi/webgpu-optical-reactive.mjs` prepares/encodes them without owning
large payload allocations or submission. The frame graph owns immutable upload
slots, cancellation, fences and the complete scene/transport inventory.

These are HISTORY masks, NEVER rendered shadows or ray-visibility proxies.
Actual character shading/shadows still use the real mesh. Current/previous
occluder AABBs conservatively enclose affected geometry. For finite area lights,
clip the bounds above each receiving plane; project every clipped-box vertex
from every emitter-AABB vertex onto that plane. With positive denominators,
interior results are positive combinations of product-vertex results. Project
those results directly when in front; near-plane cases retain a box fallback.
Emitting lines are enclosed as complete extended sources, not four point lights.

Physical aperture support is NOT the guide's clamped 32px CoC. Let lens radius
be r, spherical focus F, focal pixels H/tan(FOV/2), and cosMin the viewport's
minimum central-ray cosine. A caller-proven scene clearance lower bound c gives
minimum forward distance (c-r)*F*cosMin/(F+r). A conservative displacement bound
is r*focal*(1/minForward + (F+r)/(F*cosMin*(F-r))), rounded up with2px padding.
Near-lens/invalid focus/unknown clearance use explicit FULL rather than a false
finite bound. Bounds/planes/cameras use the SAME current render origin.

Expanded object/shadow rectangles become an8x8 tile union via a CPU difference
grid and prefix sums: O(rectangles+pixels/64), not per-pixel rectangle traversal.
GPU seed checks explicit motion validity, current/previous central guide depth,
keys, normals and signed CoC at all positive bilinear reprojection taps. Depth/
normal disocclusion seeds are dilated BEFORE temporal accumulation; rejection
only at the final receiving pixel would leave stale aperture halos.

View-dependent reflective receivers are seeded on caster OR camera-pose change,
even with zero screen velocity at an orbit-camera target. Non-planar receivers
include BOTH character key1 and sphere keys>=3, not only moving casters. Ordinary
matte screen motion alone is reprojected: only unavailable border/disocclusion
support is rejected. Packed normal alpha must be zero, not Hit0 distance.

Horizontal dilation is BYTE-EXACT the existing `ray-dof-reactive.js` factory.
Vertical adds only final OR of the already aperture-expanded tile union, so
transport rectangles are not expanded a second time. FULL encodes just seed
and returns THAT texture. A cancelled preparation never publishes a partial
bank; aliased frame/tile packets reject. Masks are three RGBA8 targets (12 B/px),
tile payload is4*ceil(W/8)*ceil(H/8) bytes and frame uniform32 B. Inputs and
history are additional. RHI does not allocate these resources implicitly.

## Limits And Caller Obligations

Canonical camera ySign=-1 only; native hosts must use a verified convention.
Limits:4M view pixels,32 bounds pairs,16 finite lights,32 receiving planes,
2048 shadow work items,512 rectangles and384px separable support. Exceeding
work/support or incomplete planar receivers uses FULL, not dropped influence.
Indirect/transmission/media with dynamic casters use FULL; camera-dependent
transmission/media also use FULL. Missing authoritative submitted guides does
likewise. Unknown feature keys reject instead of silently ignoring transport.

This is NOT a complete world-support certificate. Clearance must bound distance
to ALL relevant surfaces, not just collider centers or center-ray hits. Receiver
planes must cover planar receivers; non-planar seeds cover characters/spheres.
All relevant lights must be represented. Directional Sun, arbitrary imported
receivers and changing media need additional adapters or explicit fallback.
Previous guides/normals and camera snapshots must correspond to the submitted
physical sample epoch. No dynamic bounds is not proof of static transport:
animated lights/materials/water and camera-revealed subpixel/hidden geometry
must participate in change policy. Center guides alone cannot establish that.
Do not set the temporal owner's supportReady from a label or this planner alone.
F64 projection plus padding is NOT a planet-scale WGSL rounding certificate.

## Actual Evidence

Final archive `docs/evidence/optical-reactive-support-receivers-20261108/`
contains73 GPU artifacts, four native receipts and11 source snapshots. Actual
hidden D3D12 executes all three modules and feeds their returned mask into the
submitted temporal owner. Twelve256x128 cases compare EVERY pixel with an
independent dilation/tile oracle: static, dynamic, wide area penumbra, reflections,
non-planar character/sphere receivers, matte camera motion, zero-motion camera
reflection, invalid normal, depth/normal disocclusion, missing history and
unsupported indirect transport. Camera motion rejects5632 border pixels while
keeping the interior; reflection-only pose change rejects900 pixels, not all.

30,452 independently projected real-FBX surface/light/lens witnesses include
14,432 shadow witnesses. Tests additionally recompute samples from the original
94,800 indexed triangles using a normalized-ray inverse-focus construction.
The high-emitter case rejects16,128/32,768 pixels; the low extended lamp correctly
affects22,528. An initial universal below-half locality assertion was inappropriate
for that physically wide penumbra: the low-light case is RETAINED, not shrunk,
and locality has a separate high-emitter control. No speed improvement is claimed
from the direct-product projection refinement in that particular wide case.

Three synthetic-radiance history frames isolate rejection:16,128 affected pixels
reset to fresh color/count1 on both current and vacated masks, while16,640 safe
pixels retain count2 then3 and correct RGB means. Radiance is SYNTHETIC here,
not actual rendered moving shadow/reflection imagery. Three exact WGSL modules
pass Naga; not native GPU execution. No timestamp/FPS measurement exists.

```text
node --test tests/optical-reactive-plan.test.mjs tests/optical-reactive-support.test.mjs tests/optical-reactive-support-evidence.test.mjs
```

25 focused tests pass, including10,000 geometric projection cases. Full Node
suite before the final character-receiver predicate:4,855 pass,38 skip,zero
failures,exit0 (103.7s). Final25 focused tests and the actual GPU/Naga chain
pass again with character receivers included. Earlier untracked support packs
are superseded; only the `-receivers-` archive is accepted/staged.

Next: actual live scene/central/sample scheduling with complete change/receiver
inventory, then moving rendered overlap/thin-geometry/shadow/reflection quality
and CPU/GPU budgets. Ordinary activation, Earth/Sun/water/media coverage,
native/XR and user's duplicate-contour screenshot remain OPEN. Public runtime
89c527150 is unchanged. Preserve every original non-optical goal as well.
