# Forest Lighting And Delivery Audit

## Surface Lighting

`shaders/webgpu/ray-indirect-entry.js:pathIndirect` samples four cosine-weighted
secondary directions. `ray-shading.js:secondaryBounceRadiance` evaluates sky on
a scene miss. The Pro manifest selects point-dependent atmospheric diffuse sky
and physical indirect transformations. This is sampled one-bounce transport,
not analytic room irradiance or full multiple scattering. Eligibility includes
the path solver, near receivers under80m and exclusions for water/rings/line lights.
Occlusion only includes geometry represented by `traceScene`, not arbitrary
late raster forest meshes.

`engine/render/static-world-layer.mjs` supplies authored ambient RGB modulated
by Sun elevation. `rigid-surface.mjs:rigidSurfaceRadiance` multiplies this by
albedo; it does NOT integrate visible sky or the local fog field. Raster
character lighting likewise uses authored sky ambient. Camera-ray haze/fog
composition must not be described as surface illumination.

## Grass Delivery

Local afa481a80 includes2500tufts merged into the forest mesh. Published runtime
fa911a417 excludes this newer forest work (see PNG release receipt). The authored
spawn clearing has no grass within5m; blades are approximately12–34cm before
edge fade. Missing grass in production is a release difference, not a validated
GPU disappearance. No fresh browser image was available for this audit.

## Pending Shadow Integration

Current uncommitted work connects real rigid-mesh depth shadows to direct Sun
on forest ground/vegetation and the solar fog source only. A144B receiver ABI
converts camera-relative or normalized-volume positions to mesh-local metres.
F64 anchor subtraction precedes F32 packing. One map is shared across views.
Ambient is intentionally untouched: shadow visibility is not sky irradiance.

Focused24Node checks and host syntax PASS. Depth owner tests use mock devices;
they are not actual depth-draw/receiver image validation. Actual GPU draw,
normal browser image/console/FPS, native integration and release gates remain
OPEN. Do not publish this intermediate integration as a verified graphics fix.
Sun lens glare still needs atmospheric/fog beam extinction and disc visibility;
this audit does not claim that request implemented.
