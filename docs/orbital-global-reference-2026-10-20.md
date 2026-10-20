# Independent Global Torus First-Contact Reference

Source-only CPU reference checkpoint, not a production shader or renderer fix.
`tools/orbital-global-first-reference.mjs` finds the nearest of BOTH tube radii
on the original finite ray interval, including a later surface after clipping.

The local torus implicit polynomial is derived as
`(x+(dot(p,p)-r*r)/(2*M))^2+y*y-r*r`, where p=o+d*t and world radial X=M+x.
Ascending quartic coefficients retain tiny nonzero leading terms. Recursive
derivative roots partition monotone intervals before bisection; a sign-only
scan is insufficient for inside/inside pairs. The constant coefficient uses
an expanded, rationalized expression to avoid losing an exact tangent through
subtraction of approximately125-squared terms.

The oracle explicitly throws `ORBITAL_ROOT_UNCERTAIN` at an ill-conditioned
stationary contact instead of reporting a potentially merged pair as a precise
first root. This includes a reproduced866um ambiguity and exact tangency.
Binary64 numerical scope is not a formally outward-rounded certificate.

Inputs are finite local origins within4096m, unit direction within3e-5,
major radius10000..1e8m, tube radii8..2048m, major>32*outer and a clipped
parameter interval within0..8192m. Unsupported domains throw. Returned points
stay binary64 even for Float32Array inputs; inputs are not mutated.

Run `node --test tests/orbital-global-first-reference.test.mjs`.
Ten tests cover radial/oblique contacts, both radii, clipping, near paired
roots, uncertain tangencies, misses, far-side roots, domains and typed inputs.
No runtime import, native/GPU change, scene presentation, performance result
or public deployment follows from this checkpoint. Experimental shader/scene
integration in the primary workspace is deliberately not included.
