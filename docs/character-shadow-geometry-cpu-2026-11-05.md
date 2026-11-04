# Shadow-Only CPU Packing Candidate

Successor: `docs/character-shadow-geometry-api-2026-11-05.md`. A real shared-body
constructor-flag API preserved geometry but FAILED its own cost gate; reverted
and isolated. The17.72% below remains only the stripped-source result, not an
API/game gain. Do not repeat the failed API or borrow this number for promotion.

## Method And Scope

The measured enabled-shadow CPU refit costs roughly4ms in the ordinary public
Earth view. This candidate removes unused UV work, not triangles or precision.
`tools/candidates/character-shadow-geometry.mjs` transforms ONLY a SHA-pinned
current `engine/character/shadow-bvh.mjs` into an isolated module. Ordinary
renderer imports, generic refit API, shaders, native code and settings are
unchanged. It is not a production feature or a frame-rate result.

Full shadow BVH triangles retain stride16; positions0..8, UV9..14, padding15.
Negative node-count metadata selects that region. Actual nearest/any-hit and
line-emitter helpers read only positions0..8 and all eight node words. Legacy
`traceCharacter` material sampling reads a DIFFERENT triangle prefix and keeps
its UVs. Turing independently audited both browser and shared native readers.
GPU refit currently writes UVs but does not consume the BVH UV output.

Candidate removes UV input validation, six UV stores per triangle and the
UV-alias-only deferred-leaf scratch/copy. All topology, transform arithmetic,
f32 stores, position/model validation, padded bounds, escape links, metadata and
nearest/any-hit predicates remain unchanged. Unused UV/padding remain zero on
the candidate's owned fresh packet. This is an explicit geometry-only contract,
NOT permission to weaken the existing general mutable-UV/alias API.

Source guard traverses the actual WGSL reader closure, excludes legacy UV
sampling and checks exact triangle/node access offsets. Initial guard omitted
`characterEmitterBoundsInterval`; coordinator inspected it and added its
node0..2/4..6 reads. Independent review then required the exact fast-line
reader multiset/base, also added. Future reader changes must re-audit this
contract; source checks are not GPU execution.

## Actual Corrected CPU Gate

`node tools/bench-character-shadow-geometry.mjs` uses five authored FBX cases:
idle, running, jumping, repeated idle and rotated running;65691vertices,
94800triangles,189599nodes. Signed zeros restored, baked topology checked,
canonical expected geometry checked before timing. The canonical source is
CURRENT fused refit, not the slower historical d4 fixture. Full geometry
comparison follows every measured pair outside both refit timing intervals.
60warmup pairs +240measured alternating AB/BA pairs,48measurements per pose.

First report retained as PRELIMINARY/GC-CONFOUNDED: zero checking allocated an
assertion-message string for every successful word. Independent review found
this untimed work could induce GC during later intervals. The benchmark was
corrected to allocate error messages ONLY on failure, then run once again to a
new report. The first result is not used as cost acceptance.

Corrected Type7 median4.61905 ->3.80050ms (17.72%lower), p955.28172 ->5.22488ms.
The predeclared >=5%median/no-worse-p95 component gate PASSES.
592498000exact geometry-word comparisons and162582000unused-zero checks pass.
Coordinator independently recomputed quantiles from all240+240raw samples.
Both reports, pose/model/source/topology hashes and raw durations are retained:

- `docs/evidence/character-shadow-geometry-initial-20261105.json`
- `docs/evidence/character-shadow-geometry-corrected-20261105.json`

Full Node run before final reader assertions/benchmark correction:3403total,
3348passed,55skipped,0failed,61396.1966ms. Final focused4tests pass227.0043ms,
including geometry bit identity, rejection-before-publication, mutation control,
source drift refusal and the strengthened transitive-reader guard. No Cargo,
new browser tab/server, native execution or GPU candidate compilation.

## Next Admission

Do not inject generated JS into the ordinary runtime or replace generic refit
validation. Integrate a deliberate geometry-only producer API from one maintained
source, preserving generic UV mutation/output-alias semantics. Its actual
implementation needs its OWN cost gate: the current result measures the isolated
stripped source, not a future per-triangle branch or wrapper. Preserve all
consumer-read geometry words, then actual actor/shadow/movement and paired
whole-frame checks, native shared-ABI handling and scoped publication.
No shader source/layout/sample/LOD or actual shadow silhouette change is needed.
The primary Earth GPU/NVIDIA startup and full project goal remain OPEN.
