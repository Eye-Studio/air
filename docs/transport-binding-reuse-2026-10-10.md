# Transport Binding Reuse

## Implementation

`rhi/webgpu-glass-transport.js` binds scene/effects once per ordinary grouped
compute pass. Group 2 is rebound only when its read/write group or tile dynamic
offset changes. The cache is local to `encode`, not persistent across frames,
views, resize or scene changes. Diagnostic split stages still bind all groups
in each fresh pass.

The production pipeline builder uses the same explicit scene/effects layout
prefix for every stage of each transport. Read/write scratch layouts differ
only at group 2. Keep this invariant when adding stages; an incompatible prefix
requires rebinding. Dispatch order, pipelines, scratch ownership, offsets,
depths, shader sources, samples, posed silhouettes and effects are unchanged.

For the six-tile four-stage glass test, setBindGroup calls fall from 72 to 14.
This is an API-command reduction, NOT a measured frame-time improvement.

## Evidence

`node --test tests/transport-stage-profiling.test.mjs`: four pass. Mock dispatch
snapshots match the fully rebound diagnostic path, including smaller second-eye
dimensions, different scene/effects groups, return to the first cached view,
dynamic offsets and stage depth. Full suite after the repeat-view assertions:
959 pass. Build succeeds:
app.d5a425adbd.js / character.2d1e839b04.js, dirty selected da494318.

The existing localhost4188 IAB2/tab19 was reloaded once to that candidate.
All enabled groups reached ready at 2026-10-10T15:34:16.391Z, errors empty.
Ordinary Lab/Pro/analytic/reflections/reflected shadows/Jolt-default, GPU refit
opt-in ON: mono FOV120, stereo FOV55 and FOV90 rendered actual exterior/front
black visor and reflected spheres. Output1280x720; adapter/internal resolution
not re-established. Evidence in coordinator .air-agents/evidence/
transport-binding-reuse-20261010: mono.png/txt, stereo-front.png/txt,
stereo-wide.png/txt and runtime.json. These are bounded normal-game witnesses,
not complete shadow/underwater/all-scene equivalence or controlled performance.
Mono saved GPU9.44/p959.96ms, CPU6.70/p958.40ms, rolling120. Camera/random
spheres differ from the preceding run: do NOT infer a speedup from those numbers.
Cold glassLighting100.484s and glossyExpand44.143s remain real open startup costs.
Public release remains unchanged.

Independent Cursor source review job transport-binding-prefix-review-20261010-
5a1eef42 completed exit0,90.401s, no findings/edits/scope violations. It verified
the actual prefix object identity, write/read changes, fresh pass binding and
tests. Source review is not a GPU or platform certification.

## Limits And Rejected Hypothesis

No M4/native acceptance or controlled speedup claim. The immediately preceding
ordinary stereo lab measured CPU13.10ms / GPU13.43ms, with direct6.42ms and
specular3.47ms, rolling120; it is not a fixed seeded A/B baseline.

Readonly Codex review rejected unconditional slab-axis early rejection as an
unproven exceptional-input equivalence: unchecked callers can supply nonfinite
values, and WGSL min/max exceptional behavior is not a universal IEEE contract.
No such BVH edit was applied. Review was source reasoning only, not a GPU repro.
