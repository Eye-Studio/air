# Actor Cell Residual: Conservative Component Only

`engine/world/actor-cell-triangle-residual.mjs` owns/schema-validates a copied
v3/v4 packet and extracts the actor frame and four cell heights internally.
Whole-triangle plateau/single-cell admission uses the reference enclosure.
Height extrema on the coordinate rectangle are evaluated at its four corners
with outward intervals; subtracting independent height and altitude ranges
still loses correlation. Unknown domains never become empty terrain.

Five tests pass, plus six coordinate tests. Source authenticity, current
generation, Math.atan2/WGSL agreement, approximation/root/physics/runtime
acceptance remain unproven. No application import.

Coordinate-only replay of retained tile9 diagnostics admits indices10/13 only.
Residual intervals are [-7.200638469,7.224266653] and
[-7.102401510,7.224511412] metres, much wider than respective .0998974/.1033007m
targets. Thus neither triangle receives a useful approximation certificate.
No field samples, terrain preparation, GPU run or FPS measurement was added.
Next work must retain coordinate/altitude correlation, not raise error limits.
