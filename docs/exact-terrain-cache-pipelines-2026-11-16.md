# Actual NVIDIA cache pipeline creation

One bounded D3D12 owner10784 completed exit0 in8655.581ms, no deadline expiry
or GPU validation errors. RTX3060Ti, driver32.0.16.2114. All three actual-source
modules reported no compilation messages and their pipelines were created:

| Pipeline | createComputePipelineAsync wall interval |
| --- | --- |
| warm consumer |2191.969ms|
| cold seed |2831.840ms|
| pending advance |1439.677ms|

These are API wall intervals, not isolated driver CPU or cold-cache compiler
measurements. Process time includes fixture loading and device setup.
There were0 GPU dispatches: no cache fill, rendered image, warm-hit timing,
ordinary browser/native FPS or whole-renderer startup acceptance follows.

Enabled limits derived from actual warm layouts including cache bindings:
2 uniform buffers,7 storage buffers,11 sampled textures,1 sampler,4 storage
textures per compute stage. The standard8-storage-buffer route is preserved;
unsupported adapter limits refuse before device creation. One CPU limit test
checks cache-resource accounting and refusal.

Implementation: `tools/exact-terrain-cache-pipelines-gpu.mjs`, explicit90s owner.
Receipt: `docs/evidence/exact-terrain-cache-pipelines-20261116.json`.
Generated WGSL, owner and logs remain in the original owned directory. Do not
repeat this unchanged pipeline-only gate. Next: complete-frame cold fill, warm
consumption and complete-reference image/cost comparison.
