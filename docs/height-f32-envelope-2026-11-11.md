# Rounded Scalar Height Envelope

## Arithmetic Contract

The reference height pyramid bounds a real multilinear height expression. It
does not bound every intermediate F32 result. This step adds an explicit error
enclosure for the declared scalar mix/camera-correction polynomial, not for a
whole terrain query or arbitrary shader.

Primary specification checked: [WGSL dated2026-11-06, floating-point rules](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy).
Addition, subtraction and multiplication permit either adjacent F32 result;
subnormal inputs/outputs can be flushed. Mix inherits linear interpolation
arithmetic. Reordering is permitted; fusion must not worsen accuracy.
Therefore half-ULP round-to-nearest assumptions alone are insufficient.

The model uses unit2^-23 and a fixed64-operation contract for the scalar linear
height polynomial. A magnitude-based gamma reserve and subnormal allowance are
separate from reference bounds; endpoint expansion is outward. Height operands
are restricted to physical finite values within12000m and weights to[0,1].
This contract excludes coordinate normalization/trigonometry, sampling coverage,
bilinear interpolation and weight-generation error. Those inputs need their own
enclosures. gpuCertified staysfalse for ray pruning until those gates close.

## GPU Protocol

One bounded Dawn D3D12 process evaluates canonical mix/correction, expanded,
alternate and fma-like expressions. Cases include explicit cancellation,
subnormal and inactive controls plus height texels from the retained actual v4
field with deterministic weights. Save all scalar inputs, interval results,
generated WGSL, helper source, diagnostics and complete raw outputs.

Every finite output must lie in the proposed arithmetic enclosure. At least one
output must fall outside the old reference-only bounds so the test cannot pass
without the missing rounding allowance. This qualifies sampled scalar arithmetic
only, not a whole ray, GPU performance, Metal parity or a production change.

## Result

Actual RTX3060Ti/DawnD3D12 owner25764 terminated0 in0.564s. All518cases x4
variants (2072 finite outputs) lie inside the model.418outputs escape the old
reference-only bounds; the cancellation row is[0,-2^-13,0,0]. All three buffers
destroyed/no GPU errors. No frame/FPS or ray-pruning improvement is claimed.

Archive `docs/evidence/height-f32-envelope-20261111/`:92588B,
SHA256 `4648ca9af6e55942153a51c0c847a04d819ea2446511ce0113138279f8973e58`.
Independent verifier recomputes CPU bounds and every output check, validates
actual scalar packing, and rejects corrupted raw outputs/inputs or bounds.
The512 real-texel cases reproduce from authenticated source a1f9e060 and seed.

Independent review found no scalar enclosure violation under the declared
operation graphs. The reserve is absolute-term based, not relative to a tiny
cancelled result. Maximum observed reserve is0.366214m.64is a combined budget
for rounding/input/flush effects in these bounded mix/correction graphs, not
permission for64 arbitrary operations with unrelated large cancelling terms.
Actual incoming heights/weights must already be enclosed; this does not supply
their coordinate, bilinear, smoothstep, radial or ray-domain certificates.

Capture provenance limit: builder source was snapshotted in-run, but its imported
reference helper and driver were not. Reference helper remained unchanged from
dc0de8414 during this capture. Future driver saves both; the completed GPU proof
is not rerun unchanged or relabeled to hide that omission.

Five model tests plus actual-output/source/corruption tests pass. Next enclose
geographic segment domains and upstream height/weight arithmetic, then couple
the hierarchy to actual273ray replay and positive-hit/boundary controls.
