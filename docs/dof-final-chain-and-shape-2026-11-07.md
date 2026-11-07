# DOF final chain and filled-aperture rejection

Successor: `dof-disc-candidate-2026-11-07.md` implements an explicit filled-disc
candidate passing these unchanged shape/energy gates; binned remains rejected.

## Decision

The opt-in binned operator is NOT admitted as finished bokeh. Its energy,
centroid and transport-order tests pass, but its point-spread SHAPE fails.
Keep the ordinary/public default unchanged. Do not fix this by weakening the
shape gate or by declaring the existing energy assessment a visual acceptance.

## Actual Full Chain

`tools/dof-final-chain-gpu.mjs` executes exact generated `outputRadiance`, the
real `createWebGPUDofOwner`, and exact generated `outputResolved` on Dawn D3D12.
Controlled retained HDR/depth input is 128x80, not an ordinary game capture.
The source correction, per-view layered chain and final optics execute in one
command encoder. Display PNGs use a CPU display transfer for diagnostics; this
does not execute ordinary post-history/upscaling/display shaders.

One owned GPU job completed exit0 in1.241s under 6GiB/120s/4GiB-free/256MiB
guards. Thirty control frames cover all3methods, above/disabled/underwater,
omission/repeat and independent half-quantized CPU source-extinction controls.
Raw meter HDR, source alpha, provenance-dependent final history alpha, zero
fast-finish CoC and motion metadata pass. Resolved optics RGB is byte-identical
to blurred HDR with exposure1 and flare off: no second water attenuation.
Validation/device/cleanup errors: zero. CPU exp comparisons use relative.004,
not a claim of bit-exact GPU transcendental evaluation.

Source/final pipeline host times including module creation, diagnostics and
pipeline await were22.06/166.55ms; standalone owner stages14.30/13.12/34.60/11ms.
These are one observed process, not guaranteed cold compiler times on all GPUs.

Two empty-pass hardware timestamp markers bracket the whole chain. Ten frames
per mode, discard2, retain8: median GPU intervals0.131072/0.065536/0.131072ms;
p950.131072/0.131072/0.196608ms. Timestamps are coarsely quantized; many individual
passes resolve to zero and are explicitly null. This tiny fixture is NOT game
FPS or a representative screen-resolution budget; do not extrapolate it.

Receipt/source/PNG/raw packets: `docs/evidence/dof-final-chain-20261107/`.
`packets.json.gz` stores original `.bin` files as base64 members; the package
index binds original lengths/hashes. All178 original artifacts are preserved,
162 binary packets compressed together. `tools/pack-dof-final-chain.mjs` is the
reproducible fail-closed packer. Tests verify every original hash, current six
shader products, final/source/metadata bytes and GPU timestamp arithmetic.

## Independent Shape Gate

`tools/dof-shape-assessment.mjs` evaluates existing raw GPU gather readbacks;
it does NOT launch another GPU test. The reference is the independent 8x8
per-cell uniform-aperture quadrature in `tools/dof-scatter-reference.mjs`.
Normalize energy separately, compare full-image L1 (limit.25) and dark core
fraction (limit.05). Core means inner75% of radius; a hole has less than10%
of the expected normalized reference radiance. Exposure cannot change this gate.

All six R24 near/far cases fail. Modes1/2/3 have ~52.6%/14.6%/24.1% dark core
pixels; Noise here already averages16 frames. Normalized L1 errors are about
1.338/.810/.873. Their separate energy assessment still passes. Thus correct
total brightness does not imply a correctly filled aperture. R8 deterministic
modes also fail L1; no thresholds were relaxed to fit the current algorithm.

Exact receipts: `docs/evidence/dof-binned-impulse-20261107/shape-assessment.json`.
Synthetic unit controls accept an exposure-scaled uniform disc and reject a
symmetric equal-energy lobed pattern. The retained-frame test recomputes all
metrics and pins the exact current gather source SHA805c7e7b.

## Next Implementation Gate

Replace the sparse fixed-footprint aperture reconstruction, preserving each
source's radius and energy BEFORE mixing. A replacement must pass existing
energy/centroid/mixed-radius gates AND the new filled-disc gate, then full-chain
images, occlusion/phase/bin-boundary and screen-resolution component-cost gates.
Do not simply increase unrelated ray/path transport samples. Ordinary game
image/console/FPS, native runtime and asymmetric XR acceptance remain open.

Primary reference reviewed: [AMD FidelityFX DOF](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/depth-of-field/)
describes CoC-aware downsampling, tile classification, ring gathering/merging
and composition filtering. This is guidance, not an imported implementation or
evidence that Air currently implements its occlusion/coverage method.
