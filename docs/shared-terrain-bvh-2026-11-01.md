# Shared Triangle Search Foundation

Successor: docs/planet-mesh-ray-2026-11-01.md adds the projected shared WGSL
query and actual GPU nearest-triangle/attribute evidence. Do not interpret
the earlier no-new-query statement below as its current implementation state.
Ordinary/canonical/global-cover/FPS admission is STILL OPEN.

## Why This Delta

Current production Earth attribution (main receipt
docs/earth-character-refit-cost-2026-11-01.md) identifies reflected intersection
expansion and Solar transport as the dominant stages. No substantiated duplicate
call was found in the bounded current-source audit. This candidate prepares a
common triangle representation; it does NOT repeat the closed local-hit-as-global
endpoint or local DDA replacement experiments, nor replace canonical terrain.

## Source And Invariants

- engine/geometry/triangle-bvh.mjs owns the existing stackless indexed-triangle
  builder/refitter and topology provenance. Math, padding, traversal order,
  packet layout and capacity are unchanged from the character implementation.
- engine/character/shadow-bvh.mjs is an identity re-export of the existing API,
  including its WeakMap-backed GPU topology owner. There is no second builder.
- engine/terrain/planet-mesh-ray-packet.mjs cooks the same packed triangles into
  this ABI once per source-owned mesh generation. The f64 body anchor stays
  separate from local f32 vertex positions; source-index attributes are NOT
  geographic imagery UVs. Caller mutation cannot change a cooked packet.
- Shared storage, malformed arrays, invalid anchors/generations, nonfinite
  attributes, degenerate triangles and oversized meshes reject. No browser,
  game, physics host, IO or per-frame task is imported into this geometry layer.

## Verification And Open Integration

Existing character CPU oracle/refit/GPU-plan/preflight/source-archive fixture:
30 tests PASS, including byte-exact packets against the pinned prior builder
and UV/output alias controls. Broad research suite:3100tests/3068PASS/32skip/
0fail,97.344s. The new adapter has a separately reported focused test run;
do not infer its inclusion from the broad glob started before worker completion.
Independent worker supplied seven adapter/alias tests; coordinator reviewed and
reran them:7PASS/0fail. This includes the actual source-aligned cooker output,
indexed xyz/source attributes, f64 translation, input mutation, malformed/shared
storage, degenerate triangles and detached topology snapshots. The worker's
bounded shader-call audit found no substantiated new redundant caller.

Candidate build PASS121.2s: app.c374730568.js, character.3cbcac82e9.js,
styles.be87a848e6.css, source40840029 plus local changes. Ordinary served dist
was NOT replaced. Shader assembly PASS; native offline cargo check PASS16.92s
with52application warnings. Naga validation is not executable native parity.

No new WGSL kernel, binding, dispatch or shader compilation method is introduced.
This is NOT a first-hit certificate for the canonical bilinear field, a global
terrain cover, a measured acceleration, native runtime parity or a public fix.
Do not admit a local mesh hit as a cap on an uncovered global ray prefix.

Next substantive integration must define complete geometric ownership across
coarse/fine/point coverage (including seams and blend bands), preserve nearest
object competition, and use the SAME generation for raster, secondary rays and
contacts. Component-only packets cannot be deployed as a solution to Earth FPS.
Actual moving-view/HDR/whole-frame cost and public delivery remain mandatory.
