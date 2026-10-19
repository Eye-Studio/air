# Absent-World Intersection Specialization

The renderer's existing worldGeometry:false capability requires a zero body
radius at frame admission. The header already emits that radius as a constant.
The intersection generator now consumes the SAME flag through the pass manifest.

For absent-world shaders, keep the original initialized GravityBodyHit prefix
and return its no-hit value at the existing radius<0.5 guard. The local height
function similarly returnspos.y. No new intersection/light/shadow formula,
pipeline, allocation or setting is introduced. Default/world-enabled WGSL is
byte-identical to release parent403b077 (SHA25622dc6426489c991751414e5e1ca3936c6d72d2c87419e7cba0002b7c36b64732).

Projection is intentionally strict: exact authoritative early-return guards,
exact named-next-function footer, one function declaration per extracted span.
Guard/boundary drift rejects assembly rather than silently deleting another
function. This also handles the reviewed indented-closing-brace regression.
Do not change expected hashes or relax extraction to hide a source mismatch.

Existing dependency pruning can then remove unreachable terrain traversal.
With maxSpheres32, published typed Lighting graph sizes (world/local bytes):
Direct80557/65239, Glass81398/66080, Specular81260/65942, Glossy81718/66400.
Each loses28functions. shadeInternal/directionalShadow/getSkyColor and box/
sphere helper bodies stay byte-exact. This does not remove every world or
atmosphere dependency, or prove compiler/FPS improvement.

## Verification

`tests/absent-world-intersections.test.mjs` checks the exact old-function prefix
projection, unchanged default hash, malformed flags, moved/changed guards,
boundary indentation, all nine active pass routes and four typed Lighting
graphs. Naga validation is explicit when AIR_WGSL_VALIDATOR points to an
available executable; otherwise that one test reports a skip, not compilation.

Clean source checks: full1080tests/1079PASS/1existingGPUskip, no failures;
all four local Lighting modules validated by Naga. Pro assembly and browser
build pass separately. Existing WASM artifacts are reused, not newly compiled.
Browser image/driver/performance and published-delivery evidence are distinct
from this source gate; do not infer Metal/native/VR parity from it.

The compiled clean build was also inspected in the existing Chrome tab on
trusted localhostHTTPS4203: fixed Lab QA rendered room/character/reflections,
console errors0, return to GROUND menu worked. HUD1FPS in this constrained
session is not performance acceptance. No scene-byte equality or cold-start
speedup is claimed. Public delivery must verify the exact resulting revision.

Scope is ONLY absent-world dependency specialization on the published renderer.
This release does not import experimental water, shared terminal kernels,
world/terrain assets, physics or other dirty primary-worktree changes.
