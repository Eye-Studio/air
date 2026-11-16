# Whole-Triangle Reference Coordinates

`engine/world/triangle-reference-coordinate-envelope.mjs` copies a supplied point
frame and three world vertices. Outward F64 interval arithmetic encloses the
entire convex triangle via its world AABB. Positive-denominator small-angle
series encloses real angles; no Math.atan2 accuracy assumption is made.
The helper derives plateau and single-cell admission from those intervals and
encloses the rationalized radial-altitude graph. Unsupported projections,
non-plateau and cross-cell intervals return unknown, never empty terrain.

This is an exact-real supplied-frame component, not the CPU sampler evaluation
or WGSL rounding model. A caller still must authenticate that the supplied frame
is the current actor frame before interpreting plateau as the composed source.
No source heights are read. It does not certify height interpolation error,
clearance, first root, seams, physics or runtime rendering.

Six focused tests pass: analytic constant control, barycentric sanity samples,
cross-cell/plateau rejection, F64 input preservation, invalid domains and owned
immutable output. Sampling is a sanity test, not proof of interval arithmetic.

One coordinate-only evaluation of the 16 retained tile9 round4 triangles used
the authenticated fixture actor frame and original world vertices: 14 return
unknown (single source cell not enclosed), two are bounded. Zero field queries.
This does not prove the fourteen triangles actually cross a cell: the AABB may
over-enclose. It does show that the current whole-domain proof cannot admit
them. No old terrain preparation or GPU run was repeated.

Next derive a complete interpolation residual bound for admitted domains, and
handle cross-cell geometry without pretending the single-cell mixed-difference
formula alone certifies world triangles. No application import or FPS claim.
