# Orbital rib motion precision

The nearby ribs are analytic annular beams fixed at 100 m world arc intervals,
not a script advancing their positions every few metres. The camera-relative
phase is computed in CPU doubles in `rhi/webgpu-uniforms.js`, before f32 upload.
However, `intersectOrbitalHoops` converted each small local arc to an angle and
multiplied the hardware `sin(angle)` by the 6,571,000 m major radius. Absolute
trigonometric error near zero becomes a visible positional error at that scale.
`orbitalHoopNormalAt` used the same ill-conditioned conversion for shading.

`shaders/webgpu/ray-intersections.js::orbitalLocalSin` now uses the fifth-order
odd sine polynomial below 0.01 radians, with ordinary sine outside this local
domain. Both rib-centre construction (including its half-angle sagitta) and
rib-normal reconstruction use it. Geometry, spacing, visibility count, physical
contacts and uniform ABI are unchanged. It adds no pass, resource or draw call.

## Actual GPU evidence

`native/tools/orbital-rib-motion-fixture.mjs` extracts the production rib
intersection closure. It advances the camera phase in 128 increments of 10 cm
and compares forward beam intersections against an independent double-precision
plane intersection oracle (not the shader's trigonometry). Reproduce:

```text
node native/tools/orbital-rib-motion-fixture.mjs .air-agents/rib-motion-new
native/target/debug/water-surface-status-probe.exe .air-agents/rib-motion-new dx12
native/target/debug/water-surface-status-probe.exe .air-agents/rib-motion-new vulkan
```

The generic existing four-word GPU fixture runner retains its default strict
golden comparison, including 0.5 mm ray-distance tolerance. Its water-oriented
label does not make this a water test. RTX3060Ti, driver617.42: both backends
PASS512words. Before the fix, DX12's first distance was 89.67437 m versus the
oracle's 89.84829 m. The explicit `--native-trig-negative` control restores
hardware sine in the same production closure and reproduces that failure.
Artifacts are under selected `.air-agents/rib-motion-{before,fixed,negative}`.

This is executed intersection evidence, not full-scene image/FPS or M4 evidence.
Browser3 became unavailable before the updated scene could be visually checked.
No claim is made that every orbital/glass artefact or culling boundary is fixed.
Separate radius-alignment work is in `orbit-radius-alignment-2026-10-15.md`.
