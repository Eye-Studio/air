# World-Ray Projection Bounds On GPU

## Outcome

The GPU now derives closed position and relief-coordinate ranges from actual
world rays and T intervals. **Observed coordinates and radial values are no
longer inputs to this stage.** They are used only as independent retained
observations for validation. This advances domain containment, not terrain
clearance, skipped steps, first-root/image identity or FPS acceptance. No
ordinary renderer shader/default or production deployment changed.

Final owned child 19548 exited 0 in 1.9501371 seconds on RTX 3060 Ti, Dawn
0.6.2/D3D12. GPU, runner-cleanup and wrapper-cleanup error lists are empty.
The existing 6 GiB Job, 120 s wall and 256 MiB polled-output guards apply.
No clocks, GPU-counter restrictions, security settings or other applications
were changed. Pipeline creation took 547.4289 ms of host wall time: not a GPU
timestamp, controlled cold-build measurement or game compilation improvement.

| Check | Result |
| --- | ---: |
| Total input records | 2292 |
| Whole intervals, normal and changed origins | 2272 |
| Original-root-parameter point cases | 8 |
| Invalid-input controls | 8 |
| Signed arithmetic boundary controls | 4 |
| Supported position ranges | 2284 |
| Supported / unresolved coordinate ranges | 2254 / 30 |
| Whole intervals inside captured unit-core coordinates | 2116 |
| Actual observed position / coordinate lanes checked | 32004 / 21096 |
| Observed position / coordinate lane escapes | 0 / 0 |
| Changed-world-origin pairs with changed position ranges | 1142 |
| Frame-uniform changes with correct shifted coordinate ranges | 2254 |
| Repeat / zero-direction / omission / tail controls | pass |

The 2116 intervals are counted across both input groups. This only means their
projected boxes fit `[33,479]^2` in this captured source; it does not establish a
positive field or a useful skip. Unresolved coordinates remain explicit. Known
root parameters are projection controls, not recomputed roots, especially for
the changed-origin group. Containment evidence checks selected actual samples
inside the supplied whole intervals, not every possible floating-point value.

## Method And Data

- `tools/relief-world-domain-stage.mjs` emits one fixed WGSL module. Binding 0
  is a 32-byte world-ray/T input, binding 1 is a 48-byte output, binding 2 is a
  128-byte uniform point frame (`array<vec4f,8>`). Frame changes do not change
  shader code; a test compares generated code across different frames. The
  actual run changes grid-origin X by 64 using the same pipeline, checking
  unchanged world boxes/flags/Y and shifted X bounds with a rounding budget.
- The entry computes the full `ro + rd*[tMin,tMax]` box, then the canonical
  point projection. Its interval arithmetic includes primitive rounding,
  optional subnormal flush and all three dot-product groupings. Invalid domains
  set a sticky failure flag. Uncertain angular axes, horizons and overflow
  remain fallback, not clearance.
- An approximate GPU builtin cannot be used as an exact endpoint oracle.
  The shader separately covers its own endpoint approximation and the canonical
  operation's allowed error. Division uses 6 observed ULP then 3 enclosing ULP;
  inverse-square-root uses 4 then 2, followed by division; atan2 uses 8192 then
  4096. These are conservative source-derived allowances, not measured residual
  padding. Min-normal guards also enclose FTZ behavior. The dated primary
  contract is [WGSL floating-point accuracy](https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy).
- The model remains limited to the stated operation tree/partial contraction.
  Arbitrary reassociation and an all-platform certificate are not established.
  All mapping/field/rejection/performance certificate flags remain false.
- `tools/relief-world-domain-cases.mjs` packs every source cohort leaf, including
  budget leaves, with outward F32 T endpoints. It supplies only world vectors
  and intervals, not CPU coordinate/height tables. It matches old 80-byte GPU
  observations by ray/leaf or original-root-parameter identity. Changed origins
  add 16 to world Y. Invalid controls cover zero direction, reverse/negative T
  and NaN origin. Packed bytes, dense metadata, shared-memory rejection, flags,
  sentinels, poison tails and omission are tested independently.
- `tools/relief-world-domain-dawn.mjs` reuses the admitted capture resources and
  guarded hardware runner, pins every input and owns the coherent fixture frame.
  The live renderer's source-content/frame publication lifecycle is not added.

## Reviewed Boundary Defect

Independent Codex review caught an underbound in the first prototype's handling
of exact `+/-2^-126`: an outward helper could return the boundary unchanged.
For `a=2^-63*(1+2^-23)` and `b=2^-63*(1-2^-24)`, the exact product is just above
`2^-126` but nearest F32 multiplication returns that boundary. The old upper
helper failed to include the permitted outward endpoint. The negative case is
symmetric. The original selected-sample run did not expose this defect and was
not used for activation.

The helpers now distinguish subnormal/zero values from exact min-normal values,
step outward on the necessary side, and use zero conservatively toward the
subnormal region. BigInt/dyadic unit regressions and four actual GPU arithmetic
controls check both signed endpoints. The final uniform-input run includes
these corrections. Review verified the corrected branches and controls; Cursor
was not called while its paid-executor breaker remains closed.

## Remaining Gates

Before porting the next expensive part, assess positive-domain overlap using
these wider GPU projection boxes with the existing CPU correlated radial and
source-bound models. Then implement correlated radial/complete field support
on GPU, source-cell rectangle lookup and an amortized skip consumer. Retain
canonical fallback, exact geometry/detail and iteration budgets. Do not put
per-ray CPU QA interval tables in the game or substitute observed radial values.
First-root/image identity, live publication ownership and whole-component A/B/A
cost remain required before activation. No native/Vulkan/Metal/full-scene claim.

## Evidence

`docs/evidence/relief-world-domain-gpu-20261107/` retains ten compressed stage /
uniform / input / output artifacts, compressed full report and wrapper guard.
The decompressed report is 1066743 bytes, SHA-256
`e35d527b7207347e043fadfee3396b4a0b2b7f97d5c11c04f0db364a5bf1ce0a`.
Its manifest pins every artifact and prior input. The retained-readback test
reconstructs world-only inputs, regenerates the executed module, compares the
actual uniform to source bytes, checks every result and all mutation controls.

Use the command in `docs/relief-core-grid-gpu-2026-11-07.md`, replacing
`-ReliefCoreGrid` with `-ReliefWorldDomain` and selecting a fresh output directory.
The mode is exclusive with other relief/profiler/observer modes. `RootQueries`
only preserves the pinned wrapper/fixture protocol; this stage does not trace
those root queries.

75 focused/related tests pass, zero skipped, serialized with test concurrency
one; actual output is retained as `tests.log.gz`. The existing Pro-pass assembly
check succeeds, not a new compilation of ordinary game pipelines. Historical
unrelated audit-pin failures were not refreshed; no full-suite green claim.
