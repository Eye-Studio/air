# Missing Visibility In Single-Layer DOF

## Isolated Result

`tools/dof-hidden-plane-reference.mjs` isolates hidden visibility without GPU
filter discretization, shading changes, finite-reference convergence or near
layer normalization. It uses the same spherical-focus camera convention as
`ray-pro-gbuffer.js`, independently intersecting two frontoparallel planes:

- Black opaque foreground half-plane x>=0, Z=1.5.
- Rear plane Z=3, green where x<0. Its hidden x>=0 patch is either red or blue.
- Focus distance4, aperture diameter.5,192x128, tan(30deg) projection scale.

Both worlds have identical complete pinhole HDR and depth. At pixels behind the
foreground silhouette, finite-aperture rays can reveal the rear patch. Changing
that patch changes the correct optical image, although no single-layer input
changes. The analytic aperture result differs by up to.376116412 in one linear
RGB channel. Any one estimate based ONLY on identical pinhole color/depth must
therefore have maximum-channel error at least.188058206 in one of the worlds.
2710 pixels expose more than1% of the hidden patch.

This is NOT an impossibility claim about our renderer: it retains scene geometry
and materials. It proves that retuning only the current single-layer postfilter
cannot recover all the required visibility. An additional visibility producer is
needed for a physically correct result at those pixels. More samples of the SAME
shaded pinhole image cannot supply missing material/color data.

## Analytic Construction

For unit pinhole ray d, spherical focus P=F*d and lens X coordinate L, intersection
with plane Z=z has X=z*(d.x/d.z)+(1-z/P.z)*L. Require0<z1<z2<P.z at the ACTUAL
pixel, not merely z2<F. The fixture enforces this condition.

For a uniform unit-disc lens, the marginal CDF is
`C(k)=.5+(asin(k)+k*sqrt(1-k*k))/pi` inside[-1,1], clamped outside. Define
`k(z)=-z*(d.x/d.z)/((1-z/P.z)*apertureRadius)`.
Rear visibility is C(k1); green visibility is C(min(k1,k2)); newly exposed hidden
patch visibility is their difference. Red-world output is(hidden,green,0), and
blue-world output is(0,green,hidden), with alpha1 in both.

Four CPU tests check the CDF, same-input ambiguity, actual spherical-focus
validity, and an independent65536 lens-ray intersection cross-check at five
pixels (absolute visibility difference<.001). The analytic argument supplies
the result; finite ray samples are a separate numerical control.

## Rendering Decision

Do not claim near-layer sorting alone fixes the geometric sphere discrepancy.
Both ordering and hidden fill remain involved there. The next implementation
must define and produce additional optical visibility, not just tune coefficients:

1. Preserve ordinary pinhole HDR/depth and raw exposure-meter input.
2. Bound the extra work to defocused occlusion regions; do not retrace every
   shader effect over the full image merely because DOF is enabled.
3. Produce hidden radiance from actual scene data (additional visibility layer
   or lens rays). Reuse shared scene/intersection/material/transport stages;
   no browser-only geometry or duplicate monolithic rendering path.
4. Keep reconstruction from visible pixels an explicitly approximate fallback,
   not authoritative hidden radiance. A single peeled center layer is not proof
   for arbitrary multi-occluder aperture visibility either.
5. Verify both hidden-patch worlds and an ordered two-layer control, then retain
   existing energy/phase/filled-disc gates, ordinary moving-image and total-frame
   cost gates. Native/XR/mobile contracts remain part of acceptance.

This step changes QA/knowledge only. No extra GPU process, production shader,
default, deployment or runtime behavior changed. Previous actual split GPU
results stay scoped to `dof-geometric-occlusion-2026-11-07.md`.
`node --test --test-concurrency=1 tests/dof-*.test.mjs` passes132/132 in7.85s.
Independent read-only mathematical review found no blocker for the fixed
fixture and confirmed the single-layer-only scope of the result.
