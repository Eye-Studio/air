# Relief Window Separation Hoist

Status OFF, narrow v4 GPU root gate passed. No full-frame/performance acceptance.

The v4 point-pair trace sample recomputes whether actor/camera supports are
separate on every march step. This depends on read-only descriptors, planet
radius and point frame, not the sampled position/direction/time. The candidate
`shaders/webgpu/relief-window-separation-hoist.mjs` computes that same expression
once per admitted root ray and passes its bool to a cloned trace-sample helper.
No private-global cache or persistent state is added.

The original sample helper and all other functions stay byte-identical. The
root's steps, bounds, retries, tolerances and return semantics are unchanged.
Descriptor reads occur only after existing header, shell and ray-length checks;
the new helper returns false before v4-only descriptor reads on other versions.
All uniforms/storage must remain immutable for a dispatch. This is not a
precomputed host authority or permission to skip invalid/missing relief.

Three CPU tests verify source preservation/call placement/drift rejection.
Independent static review found no actionable issue under immutable bindings.
Eight full Direct modules (line lights on/off) pass native Naga validation.
Exporter: `node tools/export-relief-window-separation.mjs ABS_NEW_OUTPUT ABS_VALIDATOR`.
The first exporter attempt omitted maxSpheres and correctly failed Naga on
`array<Sphere, undefined>`; fixed export explicitly supplies32. No GPU executed.

Actual v1/v2/v3 and broader v4 root parity, overlapping/separate fixtures, boundary
cases, full frame/cost and native/backend acceptance remain open. Do not claim
an FPS/compiler improvement or activate from source validation alone.
This is distinct from the previously rejected private point-statistics memo
and grouping-only light variants; do not repeat their unchanged probes.

## Actual V4 Root Gate

Child16180 completed16.470s/errors0.432 controlled rays over the real captured
v4 point-pair packet:144positive roots/288misses, all candidate output bytes
equal canonical. The finite short-ray control changes144root words. Both
pipelines execute the full canonical marcher; no step/tolerance reduction.
This probe does not measure GPU timestamp cost or full-frame FPS.

First child22124 failed20.489s because the negative-control text replacement
modified an unrelated earlier return, leaving the root output unchanged. Its
canonical/candidate results already matched, but that run was not accepted.
The corrected control changes the exact test entry maxT from50000 to0.01;
the failed setup is retained rather than repinned as success.

Evidence `docs/evidence/relief-window-separation-gpu-20261116.zip`, SHA256
`c7beb93705a996832e973f375fe117e4f3f35dd8642c80204716e8f0b0630b58`.
Archive contains actual packet/frame/query bytes, all three full WGSL sources,
outputs/diagnostics and owner receipts. Replay authenticates input/source pins
and recomputes root/control counts. Owners terminal; no default activation.
Version1-3/invalid and varied overlap/separation cohorts, full frames/cost and
native backend acceptance remain open. Do not infer broad root correctness
or acceleration from this one captured v4 stream.

## Complete Controlled Direct Result

Child25444 completed258.095s/errors0. All56F16 images match original five-stage
Direct byte-for-byte, finite/alpha1, seven modes and four alternating pairs.
Same16B scratch ABI, tiles, schedule and formulas; only root-source hoist differs.
No actor/post/presentation or full ordinary game frame is included.

| Method | Original ms | Hoist ms |
| --- | ---: | ---: |
| 0 | 8.847 | 8.716 |
| 0.5 | 20.513 | 21.529 |
| 1.5 | 11.108 | 11.174 |
| 2 | 10.519 | 10.617 |
| 2.5 | 3.408 | 3.342 |
| 3 | 3.408 | 3.310 |
| Headlamp off | 1.802 | 1.638 |

All modes remain inside the existing non-regression budget(+10%+0.15ms), but
small mixed-direction changes do NOT establish reliable acceleration. Do not
promote this as the FPS solution or repeat unchanged timing sweeps.
Candidate localLighting API wait48.230s versus original26.873s; candidate
prepare62.870s/solarVisibility29.514s remain severe. Compile order/cache effects
are not balanced, so these are observations, not a cold-compiler comparison.

Archive `docs/evidence/direct-window-separation-cost-20261116.zip`, SHA256
`035d775436c99a05c4033a97de1e8bb1f6b26f60488df92687c6e903148574d3`.
Replay recomputes56timestamps and image equality. Both root/fullDirect owners
terminal. Remains OFF: no useful measured benefit to justify integration,
versions/invalid/variedcohort and whole-game/native gates still open.
