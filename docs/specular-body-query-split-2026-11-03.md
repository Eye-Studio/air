# Canonical Specular Body-Query Fission

## Scope And Implementation

Research branch `codex/specular-body-query-split-20261103`, based on 55b826437.
This is pass decomposition, not a new terrain root formula or another spatial
hierarchy. Default behavior and public c11360f41 remain unchanged.

`shaders/webgpu/specular-body-query-split.mjs` transforms the canonical dry
384-byte five-stage graph into prepare -> bodyQuery -> expand -> lighting ->
solarLighting -> compose. The producer calls the original
`intersectGravityBodyHit(base.reflOrigin, base.reflDir)`. Seeded scene-trace
clones retain original sphere/box/character/ring/material competition and the
independent bodyDistance result; only the body-query call is replaced.

No new buffer, resource binding, stride, camera approximation or geometry
threshold is introduced. Group2 binding1 already belongs to the tile uniform.
The producer temporarily stores the normal in leaf.ro and (t,isTerrain,0) in
leaf.rd. Prepare does not write a leaf; Expand reads the alias and replaces the
ENTIRE leaf before lighting. All six dispatches must share the same tile and
scene/uniform snapshot before scratch reuse. This is an explicit lifetime
contract, not permission to consume a partial leaf elsewhere.

`specular-body-query-registration.mjs` registers the same pure source factory
in browser modules, native assembly and test loaders. Manifest opt-in
`specularBodyQuery:true` runs AFTER existing pruning, source specialization,
directional rewrites and point fusion. The stage getter and Pro pipeline owner
use the matching six-stage schedule. False/omitted retains the original graph.
Enabled admission requires explicit dry world relief. Unsupported layouts,
function policies, collisions and already split graphs reject rather than
silently accepting potentially invalid transient storage.

## Evidence

- Focused source/integration tests: 17 PASS, including actual Naga validation of
  all 18 modules across full/single-v3/directional dry profiles.
- Generic transport tests: 21 PASS. Additional actual six-stage host oracle
  passes grouped and diagnostic dispatch, two view slots, resize, nonmultiple
  tile tails, producer/consumer snapshot and scratch ordering.
- Independent Franklin review found missing native filename admission and late
  nonworld opt-in rejection; both corrected and capability tests rerun.
- `node native/tools/validate-pro-passes.mjs`: PASS assembly only.
- `npm run build`: PASS, 109.4s, isolated dist only; existing HTTPS4173 output
  untouched. `cargo check --offline --manifest-path native/Cargo.toml --bin
  gl-native`: PASS, 8.80s, 52 existing warnings, no native game launch.
- Complete Node suite: 2935 tests, 2901 PASS, 34 skipped, zero failures.
  The separate focused Naga run above explicitly executed its 18 modules.
  Initial suite exposed four capability-source assertions missing the new
  forwarded option; assertions were updated and the complete suite rerun.

Actual Vulkan pipeline creation on NVIDIA GeForce RTX3060Ti, driver617.42,
using existing native wgsl-pipeline-probe.exe, no window:

| Exact module | Bytes | Observed creation ms | SHA256 |
| --- | ---: | ---: | --- |
| originalExpand | 109786 | 2033.080 | eda82bedf48ee09b832915e79e70affe7a26bb2dfa9ca8219d93573dc6b80c7e |
| bodyQuery | 62443 | 1312.215 | 265ce77c634f5d0752336c9e42b47410ab5f587a927fcb1535f2ebfe489aa985 |
| seededExpand | 52165 | 277.518 | 3307052d57598d9420a0dfe713495b82a7652c8c4d4346ed3c5ddaf98eafddca |

Reproduce packet: `node tools/specular-body-query-compile-fixture.mjs <new.json>`;
execute `native/target/debug/wgsl-pipeline-probe.exe <new.json>` from a workspace
with that diagnostic available. Fixture SHA256:
e2430d027d205f8c104ce150fd2aae89f9eab25575eb33ab8de09dd0f48128b2.
These are observed sequential creation times, NOT a controlled cold-cache A/B
or evidence of browser startup improvement. Exact packet uses maxSpheres32;
do not conflate it with the older 109768-byte authentic-capture module.

## Open Gates

Whole HDR/moving views, authentic world geometry, total GPU cost and browser
startup remain OPEN. Native loader registration and Naga do not establish
native game dispatch integration. No runtime promotion or deploy is authorized
by pipeline creation alone. Full Earth performance, LOD, water, framegen and
cross-platform goal remain active; do not close the goal from this milestone.

## Actual Controlled-Root Producer / Consumer GPU Gate

Follow-up executes the actual original Expand, new producer and seeded Expand
entries and actual scene-selection functions, with controlled external roots
and material helpers. It does NOT execute real DEM traversal or real textures.
Sources: tools/specular-body-query-buffer-fixture.mjs and
tests/specular-body-query-buffer-gpu.html. Stage generated JSON beside the page
on existing HTTPS4173; reuse Chrome3 tab1570324723. No new server/window/tab.

Final report: docs/evidence/specular-body-query-2026-11-03/buffer-report-v2.json.
Fixture SHA c91d501937193c145bc3b70ce87b1a3e7a4be6ce01c1642eee717d53df4740a4.
Two frames, 7x3 pixels, stride384, 4x2 partial tiles, 35active/7inactive rows:

| History | Compared Words | Split Differences | Omitted Producer | Reordered Producer |
| --- | ---: | ---: | ---: | ---: |
| Reset/poison | 4032 | 0 | 91 | 266 |
| Retained leaf | 4032 | 0 | 91 | 244 |

Retained mode writes ONLY metadata/base (208bytes) per row; actual prior GPU
leaf data persists between tiles AND frames, rather than being reset through
a full-buffer upload. Both histories independently match baseline all384B,
preserve inactive records and tail bytes. Controls have meaningful non-padding
accepted-row witnesses in EVERY frame: omitted4/6, reordered17/18. This closes
the initial review weaknesses of arbitrary-byte-only controls and reset-only
scratch reuse. First reset-only report is retained separately; final evidence
test pins exact current fixture and module hashes to the actual v2 report.

Actual WebGPU adapter nvidia/ampere, GPU errors[], browser console errors[].
Controlled fixture creation times are cache-dependent and are NOT startup/cost
measurements. Naga independently validates the three controlled modules and
all18production candidate modules. No full suite/native/web rebuild from this
test-only follow-up; prior build acceptance belongs to 9ff7a82d above.
Turing authored bounded fixture/tests, reviewed harness and added actual-offset
metadata. Coordinator strengthened and executed the test, not the worker.
