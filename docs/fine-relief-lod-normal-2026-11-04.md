# Analytic Normals For The Render LOD Surface

## Method And Contracts

`shaders/webgpu/fine-relief-lod-normal.mjs:createFineReliefLodNormalWGSL`
composes the existing binding-free geographic sampler. It adds analytic
`ParentGradient`, `Gradient` and `Normal`, without changing game imports,
legacy packets, root traversal or canonical production normal code.
Gradient output is `(height, metres/degree latitude, metres/degree longitude, valid)`.
Normal output is `(body-frame unit normal xyz, valid)`.

The parent bilinear gradient includes the north/south cap fade AND its latitude
derivative. Longitude wraps through the existing shared texel helper. Fine
sampling keeps direct L0 coordinates; coarse scale is `60*(size-1)/601`.
The final derivative includes both interpolated parent/fine gradients and
`(fine-parent)*gradient(weight)` for the half-degree smoothstep transition.
That last term is essential: blending normals alone is not the surface normal.

Air's spherical radial frame is north+Y, Greenwich+Z, east+X. For height H and
metres/degree derivatives, the unnormalized normal is
`up - north*Hlat*(180/pi)/(R+H) - east*Hlon*(180/pi)/((R+H)*cos(lat))`.
It uses no subtraction of neighbouring million-metre positions and evaluates
one parent/fine footprint, rather than four additional complete height queries.
No GPU frame-cost advantage is inferred from that operation structure.

Header/input validation precedes all reads. Loaded values and all derivative
outputs are finite-checked with exponent bits; normalization overflow rejects.
Radius must be finite and >=100000m; `R+H` must be finite and >R/2. Exact poles
return invalid, not an invented radial normal. Longitude is normalized before
F32 upload. At knots `floor` chooses the increasing GRID-coordinate cell; that
means decreasing latitude for row boundaries. The canonical last-row duplicated
sample convention is retained at the south cap join. These one-sided normals
are not a filtered BRDF/specular LOD or a smooth-normal guarantee across knots.

## Independent And Actual GPU Evidence

Descartes independently reviewed derivative signs, units, cap/product terms
and safety. Worker-owned `tools/candidates/fine-relief-lod-normal-reference.mjs`
uses five F64 sampled spherical positions and a tangent cross-product, NOT a
copy of the analytic gradient. It is a step-dependent oracle for smooth regions
away from knots, not a mathematical error certificate. Its ten tests cover
constant/affine/bilinear fields, tangent/sign consistency, radial-domain and
stencil rejection, longitude wrap, step sweep, generator isolation and unchanged
production WGSL. Retained26testfiles pass181tests, no skip/TODO (4741.0566ms).

Reproduce the actual normal probe:

```text
node tools/fine-relief-lod-normal-fixture.mjs <new-absolute-directory>
relief-lod-sampler-probe.exe <directory>/level-0-x.json
```

Run all14positive cases listed in `inputs.json`; both negativeControls MUST fail.
RTX3060Ti/Vulkan/NVIDIA617.42: actual global parent and ETOPO fine levels0/1/5/10,
165queries each, three separately read-back normal components: all12cases pass,
no mismatches/uncaptured errors. Truncated and all-NaN parent cases also pass.
Queries include all transition bands/corners, global regions, poles (invalid),
polar caps through +/-89.99degrees and the dateline. They intentionally avoid
bilinear knots for the symmetric reference; knot/ultra-near-pole GPU accuracy
is NOT established by this gate. Maximum component difference is
0.0000423184803825249 versus the declared0.0005 comparison tolerance.
Reversed-slope mutant fails150queries; omitted blend-weight derivative fails15.
These controls prove the reference is sensitive to both errors, not universal
coverage or a bound on all normals. Probe timings are host clocks, not FPS.

Tracked evidence: `docs/evidence/fine-relief-lod-normal-20261104.json`, with
source/query/packet/shader identities and raw bounded reports. Exact local
inputs: `.geo-lod-normal-final-20261104/`. Shared production expansion remains
28197bytes/SHA9017bf42768730f0c9e5da4605a9645fb0365b4915dc4017394b4291fe45b97a.
No app build/native window was needed: new WGSL was actually compiled/executed
by the Vulkan probe, while production imports/defaults are unchanged.

## Remaining Admission

No live RHI/default/deployment change or measured FPS gain. Geographic F32
error budgets, root/competition bounds, pole/knot fallback, temporal transitions,
transactional packet/context publication, actual images and full-frame costs
remain open. Canonical point/dual windows and actor/Jolt geometry remain intact.
Analytic normals do not authorize old Lipschitz bounds on a coarse field.
