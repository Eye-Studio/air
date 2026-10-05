# Planar Film Ray Reader

Local source checkpoint 2026-10-05. Not ordinary pouring acceptance.

## Implementation

`shaders/webgpu/ray-liquid-film.js:createRayLiquidFilmWGSL` consumes model4
`liquidFilmField` separately from model3 bulk. Concatenate `ray-liquid.js`
first for the shared LiquidFieldHit ABI. Sample returns[H,Hx,Hz,ok]; contains
returns -1 invalid,0 outside,1 inside,2 boundary. Intersect and IntersectAfter
return distinct valid miss, invalid and work-exhausted results. The caller
owns medium union and immutable joint publication, not this reader.

Cells use bilinear corner H and derivatives of THAT geometry; packed analytic
slopes are not its normals. Exact f32 global lattice coordinates define cell
widths. Samples use half-open cells with closed outer-edge fallback; stationary
ray axes use the same ownership. Moving axes choose the outgoing cell at a
starting seam, while a crossing root retains its approached cell normal.

Sorted tile AABB pruning plus per-tile 2D DDA bounds work. Each scanned tile and
crossed cell costs one work unit, max65536; standalone directory validation is
separately bounded by2048 tiles, not charged to that counter. Top roots are
quadratic; positive H bottom and exposed side faces close the finite volume.
Dry H, double roots without medium crossing and corner-only projected contacts
are not water interfaces. Known-origin excludes only exact t0, not a cell or
positive tMin. Rounded-origin residuals and near-degenerate roots remain open.

Opt-in publicationGuard calls caller `filmPublicationAdmitted()` at each public
entry and skips full-directory validation. This requires a real immutable
certificate; source-only guard checks are not production acceptance.
The isolated GPU fixture also executes accepted and rejected constant guards:
14groups each pass; rejection returns invalid intersections,contains-1 and
zero invalid samples. This checks the entry gate, not a real joint certificate.

## Evidence And Limits

Cursor reader job liquid-film-ray-reader-20261005-v1-c1aaf26d completed351.196s,
two allowed files/no violations. Codex Mencius source review found wet tangency,
corner-only wall entry and lateral boundary classification defects; repaired
and reviewer closed. Coordinator independent exhaustive f64 cell oracle:
`engine/water/liquid-film-ray-reference.mjs`. It is diagnostic, not runtime.

`tests/liquid-film-ray-gpu.html` on source4176, existing browser2/tab14 executes
the composed shader/pipeline with actual readback. Fourteen groups pass: flat,
inside/bottom exits, wet walls, corner/tangency, ramps, quadratic crossings,
negative1um film continuation, dry/empty, authored occupied graph/seams,
malformed header/pose/node and work exhaustion. Unchanged tolerances:
t2e-6,normal2e-4,sample2e-6+2e-5*abs(expected). Console errors empty.
Evidence `.air-agents/liquid-film-ray-gpu-20261005.json`; shader hash
e06e6e570124f00b28c53577cda8a0440ce0c37706f48c4a88bc88cae9e565f7.

GPU witnesses initially exposed dry-floor hits and inconsistent seam normals;
both fixed rather than weakening tolerances. Exact tangency witness uses dyadic
interval bounds; arbitrary near-tangency precision is NOT certified by it.

Production loader/runtime/view do not yet consume film. Model3/model4 union
media, internal-interface suppression, owner-specific continuation, coherent
joint pose/clock/revision/mass acceptance and clipped visible volume remain.
No ordinary long483Jolt pour, native optics, visual puddle or FPS acceptance.
Do not enable a bulk-only spill path or call isolated ray checks a scene fix.
Full1822JS suite and web build pass; subsequently added stationary-seam test
passes the12focused suite. Guard evidence is stored alongside the standalone
JSON with guard-accepted and guard-rejected suffixes.
