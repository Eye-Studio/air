# Planet Longitude Seam Portability

## Reproduction

The native global-relief integration exposed a real cross-backend failure in
the shared WGSL helper globalReliefWrapX, not a reason to change planet scale
or widen height tolerances. On RTX3060Ti/Vulkan617.42, input cx=-1,width=2160
returned1695 instead of2159. The sampled left neighbor was consequently wrong:
at latitude1/longitude180, the resulting coarse height was about-2848.35m
instead of the shared CPU oracle-5663.8564m. The production primary trace failed
its2m tolerance. DX12 had passed the same test before this change.

The observed1695 equals unsigned32(-1)%2160. This supports a negative-remainder
backend/lowering problem, but does not establish which compiler/driver component
is responsible. No vendor/compiler patch or coordinate offset is introduced.

## Shared Fix

shaders/webgpu/global-relief.js keeps remainder operands nonnegative:

```wgsl
fn globalReliefWrapX(cx: i32, width: i32) -> i32 {
  if (cx < 0) { return width - 1 - ((-1 - cx) % width); }
  return cx % width;
}
```

For positive width this is the same Euclidean wrap. The complement-1-cx remains
representable even for minimumi32; directly negating cx would overflow there.
Global texel callers use positive validated widths. Heights, source recipes,
datum, sampling footprint, iteration limits and packet versions are unchanged.
The same helper serves browser WGSL and exported native modules.

## Executed Evidence

docs/evidence/planet-longitude-seam-2026-10-28 contains actual before/after native
GPU stdout and completed browser AX capture. The native harness belongs to the
separate uncommitted native data-owner candidate; these are executed numeric
results, not a claim that ordinary native Orbit is already accepted or shipped.

- Fixed Vulkan AND DX12: wrap2159, correct neighboring heights, identical
  +180/-180 samples-5663.8564m. Production WorldDry slot18 trace passes18sites:
 14planetary rays including near-dateline and poles,14nonflat sphere-off/on
  controls, plus4equatorial tube-occlusion controls. At those four sites the
  first ordinary production hit is the actual glass tube, not the planet;
  they are explicitly NOT claimed as planetary ray validation.
- Browser WebGPU compact acceptance:16actual GPU sites, sampled-height error
  maximum0.0114013673m, reverse disabled controls and errors0. Diagnostic WGSL
  SHA2563116de8d48f681fcf40e9b72e2a80a772e56ee022b0f6f4d95e9476881e7b84c.
- tests/global-relief-seam-wrap.test.mjs executes the actual scalar WGSL helper
  body as JS against an independent BigInt oracle for3150cases across six
  widths, including i32 extremes. It observes every remainder operand and
  reproduces1695 with the old helper under an unsigned-lowering control. Those
  three tests are CPU/source regressions, not substitutes for the GPU tests.
- Focused seam/kernel/packet suite14PASS. Full Node suite and Rust103PASS/
 25ignored completed for the broader native candidate before the extra three
  seam tests were added; no numeric/source tolerances were weakened.
- Normal npm build completed91.0s at dirtycbbfc24b, app24afd56055/
  module56ab3e202e. Permanent data packs reused. This is packaging evidence,
  not FPS or shader cold-compilation evidence.

## Release Boundary

Release ONLY this shared wrap change, its focused regression and evidence.
Keep native slot18/export/profile/Orbit activation as a separate candidate
until ordinary-scene acceptance. In particular, don't stage parked cooperative
sky experiments or private game-design drafts with the fix.

Public delivery needs its own terminal CI and exact HTTPS revision check.
Ordinary image/FPS, global fine-source coverage and native Earth actor/view/
photograph parity remain open. This fix does not replace that work.
