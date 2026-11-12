# Parent Longitude Scalar GPU Result

OFF candidate, not production. Exact WGSL comes from the pinned point finite-angle
policy plus the new parent-longitude-only policy; full height mixing is retained.
No interval-bound monolith, visible scene, renderer integration or deployment.

## Actual Run

`node tools/parent-longitude-scalar-gpu.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js .air-agents/parent-longitude-scalar-gpu-20261112`

Dawn D3D12/RTX3060Ti owner27364 exited0, no deadline,1502.2244ms owner wall.
Scalar pipeline API preparation187.9755ms; angle pipeline11.6259ms. These are API
wall intervals, not cold compilation, GPU execution time or scene FPS.

12305field outputs are finite.9575fall within the declared changed-source full
field bounds;2730remain UNKNOWN in that model and are NOT claimed enclosed.
48parent-angle controls pass, including threshold sides, fallback, signed zero
and subnormal inputs. Positive/negative physical controls remain correct.
No shader/validation/device errors;8owned buffers destroyed.

## Retained Evidence

`docs/evidence/parent-longitude-scalar-cas-20261112` stores raw WGSL, buffers,
contexts, diagnostics, timing report and terminal owner. Archive541441bytes,
SHA256 `5ef07306dc7f4fc201af728509fc00ed485f4ea9602f419975acd28b2c91c90e`.
The existing authenticated input archive is a CAS parent, avoiding a duplicate
12.7MB pack. The earlier self-contained pack is not selected or tracked.

`tools/parent-longitude-scalar-evidence.mjs` rebuilds exact candidate/probe/input
and bounds from the pinned original source packet. It checks field records,
all output lanes, angle echoes with permitted FTZ, sign controls and cleanup.
Negative tests reject altered values, zero field buffers, shader/policy drift,
unused-lane corruption and fabricated cleanup. Seven focused tests pass.

Source snapshots were recorded at packing time after execution; they are not
independent pre-launch attestation. Review then identified two improvements:
offline lane checks were strengthened and passed against retained raw outputs;
future driver cleanup is nested so a rejected error-scope pop cannot skip buffer
release. That exceptional cleanup branch was not failure-injection tested. No
unchanged GPU rerun was performed or claimed for these harness improvements.

## Open Gates

This is actual sampled scalar execution, not full model coverage, continuous
visibility, source-to-reference paired-error proof, earliest-root/normal accuracy,
whole-consumer image or paired frame-cost acceptance. Canonical defaults remain
unchanged; the new source is inactive. Next must connect this explicit source
policy to a bounded consumer/error gate, not repeat this unchanged scalar run.

## Retained Singleton Followup

`tools/parent-longitude-point-bounds.mjs` first reruns complete archive verification,
then evaluates the same recorded F32 sample times as singleton operation domains.
The2730previouslyunknown samples came from546widecontexts:273height-polynomial
weight-range refusals and273fine-support crossings. All2730singleton source
bounds enclose the retained GPU values. The original9575/2730run report remains
unchanged; no GPU rerun or continuous interval qualification follows from this.

The owned real-reference field also bounds all12305singleton cases. Outward F64
subtraction of each actual GPU scalar and its reference interval gives maximum
retained distance upper0.015983384306309748m, at case11158/context2231/t222750.
Actual3928.114013671875; real reference interval
[3928.0980302875687,3928.098030302218]. This is NOT a uniform error constant,
source-to-reference proof between samples, or a permissible root/LOD tolerance.
It includes the interval uncertainty of the chosen real reference at each sample.
Three focused tests pass, retaining source/input authentication and corruption
controls. No shader, runtime, deployment or FPS change.
