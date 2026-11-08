# Rejected Secondary Terrain Bound

## Decision

Do NOT activate this optimization. It preserved results but did not improve
the measured GPU workload and increased compilation cost. The candidate is
quarantined at `tools/research/bounded-secondary-terrain.mjs`; no production
shader factory, frontend setting or render default imports it. Keep this result
to avoid repeating the same unproductive experiment under a new task name.

## Candidate And Correctness

The explicit transformer clones canonical closest-hit secondary tracing. Only
when an opaque sphere/box/actor hit already exists does the body/terrain search
receive that hit distance. With no prior opaque hit, the original body query
remains unbounded. Terrain retains its original1e12 maximum; no new global
distance limit replaces it. Inclusive sphere limits retain original tie winner
logic. The cloned scene wrapper also retains the existing water winner/material
code, despite the initially admitted dry/non-orbital/no-global-relief profile.

Primary `intersectGravityBodyHit`, `traceOpaqueSceneResult`, `traceSceneResult`
and their full `bodyDistance` contract remain unchanged. Only the unique
`pathIndirect` secondary call uses the clone. Seven source tests reverse the
edits to prove cloned bodies/material/actor/water logic is otherwise unchanged,
and reject unsupported capabilities/source drift.

The first owned attempt failed during dependency selection before any GPU
work because the QA probe used an unregistered `atomicMin`. The diagnostic was
changed to existing supported `atomicStore`: any mismatch witness suffices.
The selector's unknown-function guard was NOT weakened. The fresh second run
owned child33868 exited0 in55.84s under6GiB/120s/4GiB-free/256MiB-output limits.
No shader, validation or uncaptured GPU errors were recorded.

The actual Earth DEM/house/prop frame ran49,152 secondary queries. GPU compares
all Hit fields as F32 bits, not just distance or half-precision output color:
zero mismatches,16,853 real misses and an untouched mismatch sentinel. The
primary hit buffer and direct HDR are byte-identical to the preceding coupled
Earth receipt. Sixteen full A/B/A image triplets, their means and PNGs are also
byte-identical. This selected check does not certify other views/actors/wet
profiles or generic world-scale numerical equivalence.

## Why It Was Rejected

The order is reference A, bounded B, returned reference A for each of16 time
packets. For descriptive paired comparison, discard pairs whose references
differ by more than5%. Fourteen pairs remain; ticks7/9 contain clear drift.
All remaining B/mean(A,returnedA) ratios are1.0..1.05, median1.0203. At the
observed timestamp quantization this does not establish a2% regression with
statistical confidence, but it plainly does NOT demonstrate an improvement.

Candidate preparation was6.26s versus3.45s for the reference indirect pipeline
in the same run. The large41.2s direct preparation belongs to the combined
reference kernel, not production's split tiled Direct. No whole-frame FPS
or universal shader-compile claim follows from these isolated measurements.

This disproves the useful-speedup hypothesis for this tested workload, not the
importance of terrain optimization in all possible scenes. Do not publish extra
duplicated shader code merely because its picture matches. Further work should
follow another measured bottleneck, not keep tuning this same rejected clone.

## Retained Evidence And Next Action

Evidence: `docs/evidence/bounded-secondary-rejected-20261109/`; report SHA256:
068d1d9914fd7c638e9a4ef07aaccf3a1fd10a8cd88c0fdf5733155658662fba.
The original executed source snapshot retains its then-`shaders/webgpu/` label;
the implementation was moved to research AFTER the negative result. Regenerated
WGSL remains exact. Four receipt tests authenticate sources, counters, primary
contract preservation, all HDR triplets and the negative timing decision.
Final full Node suite:5450 passed/38 skipped/0 failed in116.50s. No Cargo,
ordinary-browser or native frontend acceptance follows from this rejected QA run.

Next prioritize a clean-main selected release of the already image-qualified
point-origin/one-bounce energy correction, not the entire research branch or
the rejected bound/cache prototype. Read the actual main diff: its manifest
also differs in unrelated aperture/output passes, so copying that whole file
would accidentally publish unaccepted optics. Preserve those acceptance gates.
Native/browser full-scene cost and visual quality remain open.
