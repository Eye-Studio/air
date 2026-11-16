# Canonical Point Coordinate Bounds

OFF shared WGSL module; actual sampled GPU coordinate qualification only.
No renderer/native registration, full-field enclosure, traversal, FPS or release.

## Source Graph

Existing `radial-altitude-bounds.mjs` was ALREADY qualified on GPU; see
radial-gpu-bounds-2026-11-12.md. No duplicate radial implementation was created.
Independent specialist review identified the real mismatch: existing point
bounds target a quotient-substituted finite-angle graph, not raw atan2.

`shaders/webgpu/canonical-point-coordinate-bounds.mjs` reuses the existing
point bounds component, replacing exactly the two angle evaluations in its
coordinate wrapper with the existing normal-domain `airIvPointAtan` bound.
No core, frame, projection, support or polynomial formula is duplicated.
The alternate module has the SAME helper/ABI names: include one point bounds
module, never both. Existing finite-angle source and historical receipts remain
unchanged. Unsupported zero/sign crossings and nonpositive support remain
invalid(1,-1), not fabricated zero angles or certified empty geometry.

## Actual GPU

`tools/canonical-point-bounds-gpu.mjs` reuses the authored2186context fixture and
shader scaffold. It restores the byte-identical original pointHeightCoordinate
function from the authenticated canonical capture, removes the scalar finite
angle helper, and substitutes ONLY the alternate interval module. Five times
per context run with actual original scalar arithmetic in the same dispatch.

RTX3060Ti/DawnD3D12 child2524 exited0 after3146.285ms. Module/pipeline API
preparation2025.583ms is NOT cold startup, frame cost or cross-device guarantee.
Three owned buffers destroyed; errors/validation diagnostics0.

2184 bounded segments,2 UNKNOWN controls,10920 enclosed sampled coordinates.
All10930 scalar records, including unsupported controls, are byte-exact to the
independent original-coordinate receipt. Zero-angle and behind-body controls
remain UNKNOWN. Maximum observed interval width46.7947texels, not world error
or a guarantee of useful clearance. No continuous/first-root claim follows.

## Evidence And Next Gate

Archive `docs/evidence/canonical-point-bounds-20261116.zip`,146618bytes,
SHA256 `7da31528ad68bc0d4d682908f2638cd49e409c514f835194360e55c6ff174289`.
Raw inputs/outputs/contexts/executed WGSL/owner/source are retained. Tests
reconstruct the fixture and entire executed shader, authenticate upstream CAS,
check all scalar records, compare source functions, validate Naga and reject
narrowed bounds, allUNKNOWN, scalar corruption and zero-angle promotion.
Old finite-angle receipt tests still pass without source pin changes.

Next canonical whole-field composition must use this raw-angle module WITHOUT
the previous exact-one parent-elision shortcut. Parent coordinates, signed
weights, actual canonical rounding graph, source/view/sidecar ownership and full
coverage still require qualification. Keep UNKNOWN fallback and original root
limits. Do not repeat this fixed coordinate corpus unchanged or claim it solves
ordinary Earth/Rocket FPS, startup or broader platform/visual acceptance.
