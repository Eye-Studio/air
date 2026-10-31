# Relief Source Capability Audit

Read-only source findings, no implementation or performance claim. Existing
`worldGeometry` removes the whole world when false; it does not specialize
overview/fine/point relief modes. No matching overview-only source trial was
found in the current decision index or inspected receipts/tools. This is not
private/per-view header caching, runtime-uniform loops or a nearest-root cap.

Current `rhi/webgpu-pro-pipelines.js` and `ray-pass-manifest.js` forward boolean
`globalRelief`. Shared `global-relief.js` therefore includes v1-v4 validation,
fine/camera ERP, point projection/blend and normal paths. Actual packet values
choose runtime branches. Direct, Glass, Specular solar and atmosphere/body
queries consume these paths; specializing Expand alone is insufficient.

Do NOT assume Orbit remains overview-only. `docs/planet-scene-ownership-2026-10-27.md`
and current scene initialization install overview first, then camera-driven
fine/point replacement with `protectPrimary:false`. `terrainStatus:skipped`
does not prove absence of fine binding18 data, nor absence of binding16 terrain
for a different frame. Suppressing streaming to preserve a shader is incorrect.

A safe prospective boundary is immutable packet capabilities validated on every
accepted upload, e.g. overview-v1/no-fine/no-point. Preserve real coarse relief,
polar handling, shell bounds and normals, not a sphere substitution. Explicit
terrain absence is a separate capability. Current `prepareGlobalRelief` and
scene-buffer transactions commit/rollback buffer + bind group, not shader banks.
An upgrade must atomically publish packet + capability + ALL affected pipelines,
cloud banks and bind groups at a real-frame boundary, with generation-owned
retirement. Until that exists, reject incompatible updates or retain full
capability shaders. Native must share the contract; scene-name/altitude guards
and browser-only duplicate shader sources are not acceptable substitutes.

Ordinary frozen c2ce Orbit still needed70.423s GlassPrepare and105.463s
GlassSolarLighting in the observed run. These measurements motivate an audit;
they do not prove this proposed specialization would improve compilation/FPS.
Keep separate compile, numeric, transition/image and whole-frame gates.
