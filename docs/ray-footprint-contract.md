# Ray footprint contract (foundation)

Isolated shared module: `shaders/webgpu/ray-footprint.js`.
Not wired into the ray pass manifest or transport yet.

## Units (full-width convention)

| Symbol | Meaning | Unit |
| --- | --- | --- |
| `width` | Full projected pixel footprint diameter | world meters |
| `spread` | `d(width)/d(distance)` | dimensionless |
| primary spread | `2 * tan(fovY/2) / resY` | fovY in **radians**, `resY` render pixels |

Half-width convention would use half of that spread (`tan(fovY/2)/resY`) and store radius instead of diameter. **This module uses full-width only.**

## Propagation

1. Primary cone: `width = 0` at the ray origin, `spread = 2*tan(fovY/2)/resY` (>0 when FOV and resolution are valid).
2. Advance along a segment: `width += distance * spread`. Equivalent primary size at distance `D` is `D * spread`.
3. **`rayPixelWorldSize(0) = 0` is width at the origin, not spread.** Do not treat a zero origin size as angular spread.
4. Planar perfect reflection: preserve `width` and `spread`. Cumulative width after segments `d1+d2` must match a straight primary of length `d1+d2`. Never reset from camera distance on secondary hits.
5. Surface projection: `footprint = width * (1 / max(|n·v|, 0.08))`.
6. UV / map: `uv = |uvPerMeter| * footprint`, `texels = uv * max(texSize, 1)`, conservative isotropic LOD = `log2(max(texels.u, texels.v, ε))` clamped ≥ 0.

## Approximation class

- **This module:** conservative isotropic ray cone (max texel axis).
- **Not this module:** full optical ray differentials (Igehy), anisotropic filtering via `textureSampleGrad`, material normal variance blur.
- **Explicitly open:** curved surfaces and refraction magnification. No sphere/dielectric Jacobian is shipped; `rayCurvedRefractionUnsupported()` documents that gap.

## Integration contract (for a later task)

| Step | Action |
| --- | --- |
| ABI | Thread `RayCone { width, spread }` with each ray (Hit field or explicit args). No new FrameUniforms required for the math itself. |
| Primary | Build cone from `rayPrimaryAngularSpread(radians(fovY), resolution.y)` then `rayAdvanceCone` by hit `t`. |
| Secondary | On planar mirror: `rayPlanarReflectCone` then advance by secondary `t`. Do not pass segment `t` into a camera-distance size helper. |
| Planet | Replace camera-reconstructed `planetSurfaceView` distance/dir with caller `(rd, cone.width)` for LOD. |
| Call sites | Lab box, character, ground/night, glass/specular/glossy/path albedo rebakes that currently call `raySurfaceLod(dist,...)`. |
| Manifest | Add `createRayFootprintWGSL` to SHARED once transport integration starts; keep mip downsample helpers separate. |

## Validation fixtures

- JS: `tests/ray-footprint.test.mjs` + `EngineRayFootprint.rayFootprintGoldenCases()`.
- GPU: `native/src/bin/ray-footprint-probe.rs` loads **exact** module WGSL via Node (no copied literal), runs Vulkan compute, compares golden slots.

## Unresolved gates (not claimed fixed)

- Transport wiring / secondary albedo LOD in production shaders.
- Controlled lab LOD0 vs soft-floor visual acceptance.
- Curved / refraction Jacobians.
- Full differentials / anisotropy beyond isotropic max.
- Browser WebGPU runtime of this probe; Metal parity.
- Assembly or Naga success alone is not visual validation.
