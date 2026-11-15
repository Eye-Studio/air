# Adaptive terrain raster gate (not admitted)

The actual paired `createRebasedStaticSurface` owner now renders the same
prepared adaptive-v4 triangles used by its GPU BVH. The test uses the existing
rigid primary pass, not a substitute shader. Production remains unchanged.

## Retained result

Owned child5880 exited1 after2540.27ms, without deadline or kill error. This is
test process time, not GPU frame time. D3D12 driver32.0.16.2114 executed:

- 8625vertices /16974triangles from the authenticated packed-v4 fixture.
- A65x65 viewport: all4225 query rays and raster pixels hit the tile.
- GPU nearest-vs-brute maximum82.05micrometres, maximum89BVH node visits.
- Raster-vs-brute maximum0.0029854101161390645m: **FAIL** unchanged2mm gate.
- Raster-vs-GPU-query maximum0.00299072265625m.
- One-metre shifted raster control: minimum error0.9999144600738248m,
  maximum1.1679660591025822m: control detected successfully.
- Three query tail canaries retained; no assertion or reported device error.

The tool's normal final GPU error assertion completed before the report was
written. The failed exit is the numerical gate, not a compiler failure.
No continuous coverage, canonical first-root agreement, frame-cost improvement,
ordinary browser image, native window or physics acceptance follows from this.
Do not relax the gate or repeat this run unchanged. Earlier geographic raster
tests showed a similar setup-scale discrepancy, but that is not proof of this
adaptive result's cause. Next distinguish interpolation/setup from actual
placement using the retained pixel data before changing engine arithmetic.

## Sources and reproduction

`tools/geographic-raster-gpu.mjs` adds explicit `adaptive` geometry while retaining
the default geographic fixture. `tools/adaptive-relief-raster-gpu.mjs` owns the
90second child deadline. No ordinary runtime registration is added.

```text
node tools/adaptive-relief-raster-gpu.mjs <dawn-index.js> <new-output-directory>
node --test tests/adaptive-relief-raster-evidence.test.mjs
```

Archive `docs/evidence/adaptive-relief-raster-20261115.zip`, SHA256
`89128b6395631d66f90dd5d5fd31ffd9232f5b4a30d2c068acc759df01a2656e`, retains
owner/stdout/stderr, fixture metadata, exact packet/positions/indices/rays/camera,
query predicate, raw GPU query and both raster readbacks. The archive replay
rebuilds current inputs, independently recomputes distances and the failed gate,
and rejects missing pixels, NaN and corrupt canaries.17focused raster/query/
field/public-manual tests passed. A successful replay of a rejected candidate
does not make the candidate accepted.

## Retained-pixel setup diagnosis

No new GPU run: `tools/geographic-raster-residual.mjs` now accepts explicit
`adaptive` geometry, rebuilding the exact captured input. Software perspective
interpolation without screen snapping differs from the brute ray by at most
0.0000128245m, but differs from the GPU raster by0.0029909965m maximum and
0.0008166456m RMS. With diagnostic1/256pixel screen-vertex rounding, the
GPU residual falls to0.0004853701m maximum /0.0000288976m RMS (28.26x RMS
reduction), with no missing pixels. Its difference from the exact ray grows to
0.0029503752m. This supports subpixel setup as the main source of this retained
error; it is not a portable driver precision proof, a continuous bound, or a
reason to waive the2mm gate. The regression test preserves that failed gate.

```text
node tools/geographic-raster-residual.mjs <shift-0-hit.bin> adaptive
```

18focused raster/query/field/public-manual tests pass after this diagnostic.
Existing `primary-ray-plane-depth.mjs` is an OFF experiment, not newly invented
or automatically qualified by this result. Check its prior evidence before any
GPU proposal. No runtime shader arithmetic or default was changed here.
