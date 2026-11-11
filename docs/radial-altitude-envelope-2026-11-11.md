# Rounded Radial Altitude Enclosure

## Frozen Protocol

Follow globalReliefRadialAltitude without replacing it with a large-coordinate
length-minus-radius subtraction. The source uses camera-relative vertical and
tangent components and a rationalized radius difference. Bound the actual F32
normalization, positions, dot products, square/root and division in that graph.
Unsupported normalization/root domains stay unknown, never empty or a miss.

Input vectors/radius/height are actual uploaded F32 values. Segment time is
continuous and bounded; a result encloses the declared operation model, not an
arbitrary compiler transformation or geographic visibility. Existing numeric
helpers retain their domain/error/FTZ contracts. No application source changes.

GPU qualification copies FrameUniforms, all four input getters and the complete
radial-altitude function from the actual captured WGSL. Original496B UBO and
273rays x9spans x5times run together, including far275km and whole-range spans.
Separate toy UBOs in the same pipeline
exercise outward radial, negative height, distant tangent, high radial and
undefined zero-normal domains. Retain raw inputs/outputs, full source/dependencies
and controls; reconstruct all fixture bytes and the full shader offline.

This is not terrain composition, completed first-root/miss, GPU traversal,
frame-time/startup/native/mobile acceptance or a production fix. Parent ERP and
whole-composed-field hierarchy remain necessary before actual acceleration.

## Result

CPU module engine/world/radial-altitude-envelope.mjs requires dense finite F32
vectors, body radius1e5..1e8, camera height[-12000,1e7], segment0..1e7. It models
normalization by vector/sqrt(self-dot), with conservative inherited dot/root/
division allowances. Repeated square/self-dot ranges are intersected with the
nonnegative source-graph range. Zero-normal and unsupported roots are unknown.
All outputs are immutable and gpuCertified=false.

RTX3060Ti/Dawn D3D12 owner10248 terminated0 after606.5239ms.2462contexts with
five samples each produced12310records. All12305supported heights were enclosed;
five zero-normal records remain unknown and are not accepted as finite heights.
Their raw altitude values are NaN; only their time/marker writes are checked.
Of accepted outputs,5were negative and12300positive. Twelve owned buffers were
destroyed; no GPU errors. Sample count alone is insufficient: the retained
controls also match radial10+t, below-datum-100, tangent curvature at30..31km
and high radial100..101km within declared narrow numeric tolerances.

Archive docs/evidence/radial-altitude-20261111 is281058compressed bytes,
SHA256 9bc4b206ca7d05e910ad937ce41664ed53f1d09659b48c10bce4751207bf93ea.
It retains the actual496B UBO (SHA9c37779f), all model/helper/driver sources,
complete shader, contexts and raw input/output. Ray input comes from the
separately pinned actual-ray archive(a1f9e060); no embedded parent here.
The verifier reconstructs every UBO/cohort/case byte and the whole shader,
including original FrameUniforms layout and exact getters. Tests reject changed
UBO/rays/bounds/output, replacing the radial call with zero and zeroing tangent
outputs. Reproduce without another GPU job:
`node --test tests/radial-altitude-envelope.test.mjs tests/radial-altitude-evidence.test.mjs`.

The full-range interval is a model enclosure, not a tightness/performance proof.
Actual GPU source calls normalize; the CPU graph uses divide-by-sqrt with broad
inherited allowances. No compiler lowering was captured to prove equivalence
to every inverseSqrt-plus-multiply implementation; keep that limitation explicit.
An additional CPU test covers normal-domain inverseSqrt-plus-multiply with
inverse-root perturbations of -2..+2 F32 ULP, nearest/up/down arithmetic and FTZ
across80seeded frames. This addresses simulation coverage, not a compiler proof.
No continuous-domain/compiler equivalence, completed visibility or whole-frame
cost claim follows from these samples. Parent ERP, rounded composition, actual
hierarchy traversal and original public browser FPS remain open.
