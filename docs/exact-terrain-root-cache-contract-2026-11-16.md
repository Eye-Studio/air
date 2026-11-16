# Exact-view terrain-root reuse candidate

Status: isolated contract work, OFF and not integrated into the RHI. No GPU
cache execution or frame-cost result. The name exact refers to identity/reuse
of completed results, not a proof of the physical first zero of the field.

Recurring full-frame root tails remain cost-rejected:9.568 vs8.061ms in the
retained horizon comparison. The newly completed4 rays do not overturn this.
A different candidate is bounded reuse of completed terrain-only roots for
identical camera rays and source generation. Objects, material composition,
shadows, lighting and final scene hits must not be cached by this mechanism.
Pending/invalid/overflow states must never be published as misses or sky.

## Source Dependency Audit

`engine/render/exact-terrain-root-projection.mjs` reuses the conservative
source-derived `createFrameUniformReadProjection`, with roots
`intersectGlobalReliefDistance`, `proScreenUv` and `proCameraRay`.
For the authenticated production source it selects25/124 words:
0,1,2,4,5,6,7,10,11,56,57,58,59,72,73,74,76,77,78,80,81,82,89,107,119.
The packed key component is100 bytes, preserving F32 bits including signed zero.
Selected nonfinite values and shared buffers are refused. The source-derived
projection is not an alias analysis or a resource/source-generation identity.

Two tests independently mutate all124 lanes, check the selected set and
bit-level changes, sample phase/native eye orientation, unsupported frame size,
NaN/infinity and shared buffers. Sun and time lanes are not read by these
terrain/ray roots in this source; changing illumination alone should not evict
geometry. Focus is conservatively included even for a pinhole diagnostic.

## Required Remaining Gates

The cache key additionally requires physical relief/frame generation, shader
bank/source identity, viewport/eye/sample identity and resource ownership.
Publication must require completed submission/fence for the current generation;
cancelled/stale/pending records must be rejected. Storage must have a bounded
byte budget and correct disposal. A caller's completion port is not independent
GPU evidence. Camera/source invalidation, cold fill, warm reuse, advancing Sun,
moving-view behavior, complete-reference images and total CPU/GPU costs all
remain required. Frozen cache-hit FPS alone is not acceptance or native parity.
