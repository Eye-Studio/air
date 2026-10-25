# User Rocket Source Asset

Imported from user-provided `rocket+3d+model.zip` on2026-10-25.
ZIP SHA256: c7634b5d18212a7173ce22ddb2dd09c4c49645e435225b125e684062c5d5110d.
Original archive retained in Windows Downloads; source FBX/PNG retained here.

Files: `tripo_convert_c9d6735d-f4d1-4d25-98e6-b77bcef4dc24.fbx` and matching
`.fbm/tripo_rgb_d6b63b7f-db68-45e3-a299-1317a5c57829.png` (4096x4096).

Actual FBXLoader inspection: one Mesh named `tripo_node_c9d6735d`, one opaque
diffuse-textured material, no clips,27120 nonindexed vertices/9040triangles.
Transformed bounds: X/Y[-12.9150390625,12.9150390625],Z[~0,99.951171875].
Units in metres are not established by those raw extents; scale must be authored.
Exact-position connectivity inspection confirms165 connected components (the
initial1e-5 position-weld exploratory check gave the same count).
Four lateral body components have236-238triangles each, around signed X/Y and
Z2.6367..40.0391. The largest central component spansZ2.8320..99.9512.
Geometric connectivity is NOT a stage/engine/payload manifest. Central stage
boundaries, nozzles and any hidden Soyuz craft require inspection/authoring.

Texture pixels were inspected; no rendered model/material acceptance yet.
Source exporter supplied no separate license/readme in the ZIP. Preserve
provenance; do not invent a public-domain attribution or a real Soyuz calibration.

Data-only tools: tools/inspect-rigid-fbx.mjs and tools/cook-rigid-fbx.mjs.
The latter requires an explicit meters-per-unit scale and source up axis; the
scale1/Z-up ignored QA output preserves raw source size, not established SI size.
It retains all9040 triangles/UVs and165 component IDs without stage inference.
Runtime scene/texture/staging acceptance remains open.
