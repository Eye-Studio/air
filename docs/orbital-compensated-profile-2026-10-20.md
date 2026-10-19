# Compensated Local Torus Profile

## Purpose And Boundaries

`shaders/webgpu/orbital-compensated-profile.mjs` is a shared resource-free WGSL
numeric primitive, not a default renderer change. It evaluates the rationalized
torus profile and signed tube residual using two-float arithmetic. It takes
stored local f32 points, NOT an uncertain original ray bundle. It cannot alone
justify reducing the existing2mm first-boundary error: original-ray point
evaluation and bounded root refinement are still required.

The previous continuation was progress: actual scene queries were classified
without discarding path uncertainty. This primitive addresses the arithmetic
needed for subsequent refinement, not the remaining host scheduler/image gates.

## Implementation

`orbitalDSAddScalar` recovers a rounded sum's low component with aligned integer
significands in two u32 words. `orbitalDSProductScalar` recovers discarded product
bits from24-bit significands using16-bit partial products and modulo subtraction.
Negative product residual signs, carry and two's-complement negation are explicit.
Normal add alignment shifts stay below32, and product shifts are23/24. Division
and square root use a high estimate plus a residual correction. The rationalized
radial numerator avoids subtracting planet-sized radii.

The helper does not rely on `fma` being fused or on reassociation-sensitive
error-free float addition. If an operand or computed high result is nonnormal,
the integer residual reconstruction returns(high,0): compensation is explicitly
forfeited instead of inventing a hidden significand bit. Underflow/high-result
behavior remains backend-dependent. The API's supported flag means input-domain
admission, NOT a precision certificate. Domain:major10000..1e8, radius8..2048,
major>32radius and finite local coordinate components within4096m.

This is not a software-f64 backend or a universal correctly-rounded math library.
The200nm residual witness below is a new bounded test, not a proven worst-case
guarantee and not a changed tolerance for old transport fixtures.

## Failed Approaches

Initial conventional twoSum/FMA product recovery(r2) failed real Vulkan case0:
R10000/r8/x7.999969959259033/y0/z0; residual discrepancy0.476837um.
Replacing product recovery only(r3) failed identically. r4 recovered both scalar
sum and product low bits through integer arithmetic and passed. Reviewer Kant
then identified incorrect subnormal hidden-bit decoding; r5 added normal guards
and four direct underflow/fallback tests. Original failed fixtures/logs remain
under `.air-agents`; expectations and200nm bound were not loosened.

Independent review found no normal-range integer algebra/sign defect. Review is
not runtime evidence. The initial reviewer CPU sweep concerned the OLD float
recovery variant and does not establish an error bound for the new helper.

## Reproduction And Actual Evidence

`tools/orbital-compensated-profile-fixture.mjs` generates536 cases in bounded
batches480+56 for the existing continuation probe's512-case capacity. First r1
was rejected by that capacity guard before GPU execution; do not count it as
a shader failure. Cases cover Earth/R10k/R1e8, tube radii8/125/125.08/2048,
near-surface signs, tangential cancellation, invalid domain and subnormal
operands/results. Expected residual uses independent JS binary64 arithmetic,
not a CPU transcription of the two-float implementation.

```text
node tools/orbital-compensated-profile-fixture.mjs fresh-b0.json
node tools/orbital-compensated-profile-fixture.mjs fresh-b1.json --batch=1
node tools/orbital-compensated-profile-fixture.mjs fresh-negative.json --ordinary-profile-negative
```

Run `native/target/debug/glass-continuation-probe.exe <fixture.json>` with
AIR_CONTINUATION_BACKEND=vulkan or dx12. AIR_CONTINUATION_CAPTURE must name a
fresh JSON readback. Actual final files use prefix
`.air-agents/orbital-compensated-profile-` and suffix `20261020-r5-b0/b1`.

Actual NVIDIA RTX3060Ti:536 cases EACH Vulkan/DX12 PASS. Ordinary-profile negative
FAILS both backends with unchanged input, oracle and200nm witness. Actual maximum
residual discrepancy vs binary64 reference was1.77351466845721e-11m, identical
on these two backends. This observation is not an exhaustive-domain bound.
The four underflow tests assert no invented low component; they deliberately
do not demand gradual underflow or a specific flushed high result.

Final WGSL source SHA256:
62bb819c025b13d15462bb0fbaa3ac753a4271c6150b2ec3ad6361af90d0dc5f.
`tests/orbital-compensated-profile.test.mjs`: four focused checks pass, including
Naga of complete positive/negative kernels where the local validator exists.
Actual pipeline creation/dispatch above is separate from Naga.

Selected clean checkpoint on parentbe23eb13: only the new module, fixture,
test, this document and two skill/index entries. Full clean Node suite1213PASS,
3skipped/0FAIL (8.37s), web buildPASS3.1s. The new Naga test skips there because
the local validator executable is absent; it passed in primary. Exact JSON
equality was checked between primary, clean generation and BOTH executed GPU
fixture batches. These clean checks do not certify the dirty primary tree.

## Integration Limit

No production caller, additional per-frame resource, screenshot/FPS improvement,
Metal/M4/VR claim or public game deployment. Next: evaluate the original
o+d*t with corresponding precision, bracket/refine actual first interfaces,
retain uncertainty through continuation, and compare real scene output/cost.
Do not simply replace a propagated path error with a small stored-point residual.
