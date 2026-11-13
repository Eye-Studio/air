# Projected geometric error admission (not active runtime LOD)

engine/render/geometry-screen-lod.mjs selects the first eligible coarse-to-fine
level using an externally certified Euclidean displacement bound for corresponding
geometry. It does not derive a certificate from spacing, sampled residuals,
source extrema or the current overview mesh. Callers supply metre-based
positive-forward camera-space sphere bounds and the actual perspective matrix
X/Y scales plus target viewport dimensions. This handles Air's unusual ray-match
projection without hardcoding a conventional FOV formula.

For sphere centre(c), radius(b), displacement(e), lower forward depth z=c.z-b
and transverse bound r=abs(c.x)+abs(c.y)+b (L1 upper for L2), the projection bound is:

```text
pixelFactor = max(width*abs(scaleX), height*abs(scaleY))/2
pixelError <= pixelFactor*e/(z-e)*(1+r/z)
```

The second term includes depth-induced movement for off-axis geometry; using
only e/distance would miss it. Require z-e strictly beyond near plane. Core
binary64 subtraction/division/multiply and transverse sums are stepped outward.
Nonfinite intermediate
arithmetic, expanded near-plane overlap, unknown error or no admissible level
retains the reference/refinement path. It never forces a coarse mesh just to
fit a budget. Zero displacement is handled separately. This is a CPU projection
model, not certification of unrelated GPU transforms or shader arithmetic.

Six tests verify coarse/fine selection as viewport size/distance change,
unknown/sampled-bound rejection, near/inside bounds, invalid inputs, zero-error
and ill-conditioned depth subtraction.1000direct perturbed point projections
are checked against the off-axis bound. Independent reviewer confirmed formula
and the need for expanded near clipping, actual matrix scales and outward math.
Ten tests including prior overview CPU/GPU evidence pass; no new GPU run needed
or claimed for this CPU-only policy.

The policy assumes a fixed standard perspective matrix. Skew, lens distortion,
changing jitter/projection and other views need matching analysis. A screen-space
geometric bound does NOT certify normals/materials, shadow visibility, reflections,
physics or topology; those consumers require separate selection policies. For
stereo each eye must be admitted, not only the desktop mirror. Base-only overview
now has the model bound in planet-overview-lod-2026-11-13.md; source identity must
match. Composed-v4 and lighting/native consumers cannot inherit this certificate.
No streaming hierarchy, scene/native integration, rendered-image/FPS improvement
or production publication is part of this milestone.
