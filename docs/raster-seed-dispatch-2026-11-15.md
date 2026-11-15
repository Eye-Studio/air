# Raster seed admission and disjoint dispatch

Status: isolated, OFF. No ordinary RHI scheduling, native activation, final
image, physics agreement or FPS improvement is claimed.

## Implementation

`engine/render/raster-seed-frame.mjs` snapshots an owned 124-float frame,
viewport, source generation, target generation and view slot. Metadata is a
224-byte copy; callers cannot mutate the private snapshot through its getter.
CPU matching rejects changed epochs, view, camera, projection or target.
Epochs are CPU-only: this descriptor does not authenticate geometry or replace
the real resource owner's generation and submission lifecycle.

`shaders/webgpu/raster-seed-dispatch.mjs` supplies a shared group-2 reader for
three unfilterable float seed textures. It checks target/texture dimensions,
viewport, exact frame words, aperture zero and valid planet material/depth/
normal. Separate selected modules execute object-only covered primary or the
unchanged canonical primary behind an inverse admission guard. Source drift
fails assembly; covered module has no planetary query dependency. Existing
secondary rays are unchanged. Both modules compile in native Naga.

## Evidence

`tools/seed-mask-gpu.mjs` executed actual D3D12 GPU mask dispatches,
exit0, 750.2939ms total process elapsed (not shader compile time or FPS),
child19620 superseding the initial child30260 mask test.
Ten cases: valid, stale camera, disabled, wrong extent, wrong texture,
wrong viewport, stale FOV, stale coverage index, stale ray sign, reversed dispatch order. Valid cases assign two
pixels to covered and six to fallback. All invalid frame cases assign all
eight to fallback. Every pixel has exactly one atomic write and all canaries
remain intact. GPU errors and compilation diagnostics are empty.

These mask kernels use the actual reader/validator but do NOT run the full
canonical scene shading. Real selected modules are archived and independently
Naga-validated by source tests. Live seed production and RHI ownership remain
the next integration gate; mask success is not full-scene correctness.

Archive: `docs/evidence/seed-mask-20261115.zip`, SHA-256
`9460d1ac73c0afb2c29205819140708575cb7deebdc63db0649e08bdaa006399`.

Independent review found missing coverage-sample index and ray-Y sign words.
Both uniform vec4s are now captured and compared on CPU/GPU; explicit CPU and
GPU stale controls reject them. No acceptance claim rests on the old archive.

Reproduction:

```text
node --test tests/raster-seed-frame.test.mjs tests/raster-seed-dispatch.test.mjs tests/seed-mask-evidence.test.mjs tests/seeded-primary-evidence.test.mjs
```

12 tests pass, including exact current-source/raw-input replay and deliberate
missing/double/out-of-range write corruption. Do not rerun this unchanged GPU
probe as a substitute for integrating and measuring the actual frame graph.
