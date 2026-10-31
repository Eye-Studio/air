# Dry Solar Projection: Closed Startup Hypothesis

## Concrete Premise

The compact dry manifest already emits specularSolarLight(leaf, false), while
the generic helper retains both waterMode branches and two getSkyColor call
sites. This is NOT evidence that the GPU executes the true branch or that it
causes the stall: the compiler may already constant-fold the literal argument.
No matching dry-helper projection prototype was found in the selective audit.
This bounded source gate was chosen before another sky/surface dispatch split;
the closed Direct sky wavefront and Glass split were NOT repeated.

Research tools/candidates/dry-specular-solar.mjs projects only the exact false
helper body before dependency selection. Signature and caller remain unchanged.
Function ranges must match source slices, exact helper hash and replacement
anchors. Exactly one emitted invocation is admitted, inside specularMain with
literal false; extra/nested/runtime callers reject. Original miss-before-unshaded
order, emission handling in unchanged shadeSolarInternal, shadow masks and prior
color are preserved. Every other retained helper is byte-identical.

Graph capability must explicitly be compact/dry. Wet primaryWater=true graphs
return by identity; no water feature, geometry, field, setting or general shader
mode was removed. Unknown capabilities and reapplication fail closed. No extra
dispatch, bind-group layout, RHI hook or ordinary source registration was added.

## Actual Compile Gate

Exact captured03116 AIRATM01 frame75/tile5 Solar source:
87478B ->87043B; helper getSkyColor call sites2->1. Actual Naga validates the
derived source. NEW RTX3060Ti/NVIDIA617.42/Vulkan full Solar pipeline creation
PASS114380.573ms using wgsl-pipeline-probe auto layout, no dispatch. Session36510
TERMINAL/exit0. Cache state uncontrolled; no paired cold-compile speed ratio,
GPU numeric/cost, full-frame, browser or native-game acceptance is claimed.

Absolute creation still takes minutes and does not meet fast-startup intent.
The retained source branch is NOT established as the runtime bottleneck. Do not
relabel this as a successful water fix or deploy it based on source reduction.
GPU dispatch/frame experiments were not pursued after this failed startup gate.

## Verification And Decision

Independent Codex worker added six groups: exact false-source oracle, all other
retained helper/non-Solar identity, emitted-caller guards, wet identity, drift/
reapplication/capability rejection and actual Naga dry Lab/Earth line-light off/
on plus wet original. Coordinator added explicit malformed-range controls and
executed them. Combined67PASS/0skip/0fail; final focused6PASS/0skip after range
controls. Independent review found no blocking projection/guard issue and did
not claim that literal branches cause runtime stalls.
Final combined run including those range controls:67PASS/0skip/0fail1829.3ms.

Evidence under docs/evidence/planet-regression-isolation-2026-10-30/:
dry-solar-full-pipeline.json, -receipt.json, .log, dry-solar-summary.json and
dry-solar-focused.log. Summary checks fixture/source hashes and terminal probe
status; original source archive remains atmosphere-body-frame75.airatm.gz.
No browser action, new window/server, public deployment or main renderer change.

CLOSED as a fast-startup hypothesis: no unchanged compile retry or broad host
integration. Prior source/context/dispatch-split failures still stand. Keep the
previous positive fixed-frame results separate from this compile-only outcome.

Immediate next priority is acceptance/delivery of the already-positive
single-point source cohort, especially actual live camera v3->v4 publication and
back, rather than another speculative Solar rewrite. Original full platform,
world, game, physics, water and VR goal remains ACTIVE and unshrunk.
