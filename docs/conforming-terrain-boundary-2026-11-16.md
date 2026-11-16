# Capture-Only Conforming Boundary Geometry

`engine/world/conforming-terrain-boundary.mjs` transforms saved geometry only.
Corner/edge geometric identities select the lowest captured tile/vertex owner.
Union boundary knots are inserted into adjacent faces; faces with additions
use one interior-centroid fan preserving every collinear boundary point. All
output vertices use one shared frame/ID space. Normals are recomputed using
area-weighted smoothing. No skirts, source solves, height queries or preparation.

ONE retained actual-capture transformation:2615->2397vertices,4546->4664triangles,
253merged source vertices,48added boundary references,35centroid fans/+118faces.
Independent output incidence checks7060edges:6932paired interior,128outer,
286paired across input tile identities. Shared geometry IDs remove the former
independent boundary polylines, not merely cover them with extra surfaces.
The global32768triangle/64MiB typed geometry+scratch caps remain. JS planning
objects are separately bounded by referenced-vertex and face counts.

Every old source-error validation is invalidated, including unchanged faces
(deliberately conservative). Per-face input lineage and historical receipts
remain available but are not valid certificates. World normal inversion and
degenerate faces reject; world self-intersection, source error, GPU raster,
continuous/root/physics/FPS acceptance remain unproved. No application import.

Seven synthetic tests and a retained-evidence test pass. Reproduce from the
saved capture without preparing terrain:
`node tools/conforming-terrain-boundary-probe.mjs <new-report-file>`.
Receipt: docs/evidence/conforming-terrain-boundary-20261116.json.
Next recompute view-dependent limits and repeat original finite training/
holdout stencils against the authenticated source, charging all new queries.
