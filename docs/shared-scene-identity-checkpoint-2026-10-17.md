# Shared scene identity and disabled wetness ABI

The browser app now forwards authored sphere/box surfaceId and gpuMaterialId
through the compacted render packet. Culling, hidden player and debug sphere
preserve matching ID counts; debug identity is zero. Missing authored IDs remain
zero, preserving old scenes. No change to geometry, camera, material appearance,
LOD admission or simulation. Invalid IDs reject before uploads/frame mutation.

rhi/webgpu-scene-buffers.js preserves exact32-bit material bits through a u32
view of box lane23, with two exact16-bit float limbs for surface IDs. Legacy
material type lane20, reflectivity/emission and sphere motion lanes are unchanged.
GPU character-refit plan admission and output API remain intact; the dirty
primary uploader, which removes those methods, was NOT copied wholesale.

The Pro scene layout/bind group provide binding18 for the newer shared WGSL
surfaceWetnessScene. Its disabled packet is16bytes, STORAGE-only, zero initialized
by WebGPU and never uploaded by this owner. There is no new wetness producer or
wet shading feature here. Seven scene storage buffers plus one transport buffer
fit the existing eight-buffer per-stage budget; no new adapter-limit request.

Five new tests check actual application culling/packet fields, raw IDs including
NaN-shaped bit patterns/u32MAX, zero defaults, atomic rejection, disabled-packet
ownership, retained GPU refit and actual private Pro descriptor construction.
Existing GPU-character packing test also passes. Complete clean source suite:
1089PASS/0FAIL/1skip9.15s; production buildPASS3.4s. Coordinator logs:
.air-agents/scene-identity-clean-release-{tests,build}-20261017.log.

Actual browser-upload/shared-BoxPrim fixture11cases on each RTX3060Ti Vulkan and
DX12 backend verifies bit-exact GPU decoding, including legacy metadata and write
markers. DX12 timing metadata confirms DXC. Artifact:
.air-agents/scene-identity-gpu-20261017-v7. Uses existing pinned generic probe
2564AC285447D3EEFBD203344F56BF42B2C889BC94979215938A2B71BA5B27B7,
not a newly rebuilt engine. This is NOT full application pipeline/visual/console/
FPS acceptance or actual wetness rendering. The broader native integration tree
still has unrelated shader/RHI failures and is NOT main-ready. No website
deployment is implied by publishing this source checkpoint.
