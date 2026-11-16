# Local Lighting Call Pressure

Status: source attribution and OFF candidate, NOT a compile/FPS improvement.
Previous goal turn saved v4 evidence; this turn inspects the remaining local
lighting closure instead of repeating frozen sky matrices.

`tools/helpers/wgsl-call-pressure.mjs` counts syntactic call-site expansion using
the canonical comment masker/function parser. It excludes dead functions and
builtins, rejects recursion/duplicates and uses exact BigInt counts. It does NOT
model loop unrolling, exclusive branches, constants, compiler IR or GPU work.

Current generated dry world DirectLighting (default generator parameters,
not the archived camera-pair v4 bank):87,135 source characters/133 reachable
functions; expansion proxy5,002,788 characters. `globalReliefTexel` has2,016
syntactic copies, `globalReliefWrapX`2,016 and `globalReliefReadElev`3,024.
This explains why file length alone is inadequate, not the cause of100s waits.

## Shared First Coarse Row Candidate

`shaders/webgpu/coarse-relief-row-sharing.mjs` is an unregistered transform.
The canonical coarse sampler repeats identical first-row sampling separately
for north pole, south pole and interior. With a valid integer DEM height,
clamping rawY already makes iy0 or height-1 at the respective pole. Move that
first row before the two early returns, preserving all interpolation order and
keeping the second row AFTER both returns. Static texel sites halve8->4;
the Direct closure's texel-copy proxy correspondingly halves2,016->1,008.
Exact source-boundary guards reject changed policies. No defaults/quality,
bindings, sample counts, roots or scene configuration change.

Five source/graph/Naga tests pass. Numeric GPU agreement at seams/poles and
actual v3/v4 fields, full shader compile API comparison and full-frame cost
remain OPEN. Do not present static copies as driver instruction counts. Do not
activate or deploy before those gates; this is not another unchanged hoist run.

## Independent Specular Review

Codex Herschel performed a bounded read-only review, no GPU/build/browser work.
SpecularLighting reaches the same body query through headlamp and line-light
visibility; sky/solar are already separate. The still-untried structural boundary
is a visibility arena separate from canonical384B continuation records, preserving
Prepare/Expand/Solar/Compose identities. See
`docs/rocket-specular-shadow-batch-2026-11-11.md`; prior448B/576B layouts were
rejected, so do not repeat them or silently add a ninth storage binding.
