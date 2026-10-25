# Character BVH Vector Slabs

## Implementation

shaders/webgpu/ray-character.js::characterBvhQuery replaces its inner three-axis
slab loop with vector comparisons/division and scalar min/max reductions.
No reciprocal multiplication: nonparallel t0/t1 use the same subtraction/division.
Parallel threshold remains abs(rd)<1e-20; safe denominator1 avoids division by
zero, then parallel lanes restore near0.001/farbest and closed AABB containment.
Escape indices, triangle predicate, any-hit stop, closest-distance tightening,
packet ABI, geometry, sample count and all lighting formulas remain unchanged.
This shared factory feeds browser staged transport and native monolithic WGSL.

## Verification

Codex Sartre independently updated only the existing any-hit fixture and two
tests. Focused9PASS, coordinator reviewed and closed the worker. Pinned scalar
oracle hash remains unchanged. Exact vector-to-scalar normalization rejects
unrelated traversal/triangle/wrapper changes;16 mutant guards are covered.
Fixture378 rays includes oblique/reverse directions, parallel-threshold adjacent
f32s, JSON-preserved signed zero, root boundaries and finite/negative intervals.
Actual Chrome/WebGPU selected nearest/any-hit vs scalar oracle/CPU expectations
passed with max error0; missing-boolean and missing-nearest controls both rejected, errors[].
Synthetic18triangle BVH is not full-character image/HDR equivalence.

Historical reflection-stage hashes initially failed8tests as expected because
their projection includes the shared query. Tests now validate the exact reviewed
query before restoring ONLY the scalar slab. Old projection hashes are unchanged.
Full1303tests:1302PASS/0FAIL/1SKIP,10.49s with explicit Naga validator.
Assembly and build app58a8947c9d PASS. Offline native gl-native cargo check passed;
compiled monolithic ray SPIR-V, not native runtime/FPS or staged-native parity.

## Performance And Rejected Experiments

Same Chrome tab/adapter, HTTPS4202, seeded qa=lab-front0x414952, time12.5/dt0,
unchanged viewport/pixelScale/settings and explicit GPU character refit.
Full enabled base passes ready, each fresh120 samples, async GPU timestamps.
Stage baseline: frame11.60ms/local5.18ms; vector11.01/local4.52ms.
Early slab-loop break regressed12.32/local5.90ms. Exact-zero visibility skip
remained11.60/local5.18ms. A single loop for the same five line-shadow samples
gave11.40/local5.11ms, too small to prefer over the vector-only change.
Those three variants are ignored QA-only experiments, NOT production edits.

tests/character-bvh-runtime.html reverses only the slab with the same built host:
grouped A/B/A frame11.53/10.94/11.53ms (p9511.60/10.94/11.53), Direct
5.77/5.18/5.77ms; Specular3.67/3.74/3.67ms. About0.6ms less GPU work in this
fixed view, not100FPS or all-scene/M4/native performance acceptance.
Images inspected/errors[]; same back-of-suit QA witness, not visor acceptance.

Cursor direct-local-review-20261025-v1-ba97a9b5 completed137.34s/exit0,
correct isolatedHEAD7187094b, no edits/violations. Found exact-zero skip and box/
mesh repeated work; actual measured skip did not help, so it was not shipped.
Coordinator owned vector implementation, actual GPU comparison and A/B/A.

Ordinary local Lab app58a8947c9d all enabled base passes READY; CPU-default
character W/Space/posed shadows/reflections image inspected, errors[].
Additional ordinary Earth startup: all enabled glass/specular/atmosphere stages
READY, errors[], Jolt terrain9/9chunks. Candidate jumped/moved into a nearly
black camera view; scalar reverse control also starts inside a dark house with
daylight visible through windows. Do not call this accepted outdoor terrain or
character-shadow quality. Existing spawn/indirect-light/camera questions stay open.
World-enabled stages still observed12-16s each; no cold-start improvement claim.

## Publication

Runtime00d88644767151d3fadd7480464a559f6ff2c215 pushed to main/release branch.
Clean source audit/build passed after commit. Actions40175842977 build121116220278
and deploy121116431267 SUCCESS. HTTPS verifier confirmed revision00d88644,
built2026-10-25T08:15:11.971Z, app.8ade0488d4.js1504532B and unchanged character
8e2f5a5163/UI asset hashes. Ordinary public Lab no QA/profiling overrides:
all enabled base passes READY, W/Space/posed shadows/reflections image inspected,
console errors[], Menu navigation passed. HUD~99FPS is not the controlled A/B.
Left public menu; owned4202 server stopped/no listener, stable4173 preserved.
Full native/water/world/geography/XR and rocket gates remain open in
platform-parity-goal.md.
