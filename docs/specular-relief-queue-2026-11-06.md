# Workgroup Relief Queue: Rejected

## Decision

Actual source-derived root scheduling preserves the retained native image but
fails the Vulkan whole-Specular cost gate. Do not register it with the game,
enable a setting, or infer improvement from theoretical lane utilization.
No DX12 cost matrix was run after the Vulkan failure.

RTX 3060 Ti, retained Earth217 at 788x559, same replay EXE
`c0310410e8071bb9a898e1969bf78c157ba7a54e9cc4706dd65712b80db0a6af`:

| Arm | Median GPU ms | Nearest-rank p95 ms |
| --- | ---: | ---: |
| Original A | 19.144896 | 19.844032 |
| Queue B | 22.358240 | 23.007456 |
| Original A | 19.585616 | 21.650784 |

Candidate is 14.16..16.78% slower; baseline median drift is approximately 2.30%.
20 checked draws per arm, first four retained as warmup, remaining 16 summarized.
16 untimed reheats precede each draw; replay restores captured inputs again
after reheat and poisons/reads the full output. These are five-stage component
GPU intervals, not browser frame time. No concurrent owned GPU/build work,
profiler, counter/clock/driver/security modification or ordinary app launch.

All 60 complete outputs have native SHA
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite values and the original browser mismatch: 460 halfwords,
max absolute error 0.087890625. All three children exit 1 because that browser
comparison remains strict. No cross-backend or current browser acceptance.

## Method

`tools/specular-relief-queue.mjs` is QA-only. A 64-lane workgroup claims 256
pixel jobs from a workgroup atomic cursor, advancing one source-derived root
iteration before checking completion/refilling. It keeps a private stepper per
lane and 256 scalar results in workgroup memory. After a barrier, each lane
resumes four original dry Expand entries using the cached scalar root.

Even workgroups cover disjoint 16x16 blocks; odd groups return uniformly.
Original ceil(extent/8) dispatch, tile order, five-stage grouping, resource
bindings, payload, 384-byte ABI, math, budgets and tolerances are unchanged.
Original normal reconstruction, root masking, explicit patch traversal and
nearest scene-hit selection remain after root completion.

Only dry compact Expand is eligible: its stored reflection ray is the sole
reachable root query. Solar is not eligible because its lighting/sky paths
issue multiple different queries. Full-source SHA pins restrict this experiment
to the audited retained capture and current full/single/fused modules; ANY
dependency drift fails closed before cached-root substitution. Eligibility uses
the original negated `<0.5` flags, including NaN comparison semantics.

Canonical init/iteration extraction:
`tools/global-relief-stepper.mjs`; preceding equivalence evidence:
`docs/global-relief-stepper-2026-11-06.md`. Actual Naga and Vulkan two-draw
smoke preceded cost tests. The initial smoke predates only an eligibility
semantics fix and source admission pins; final cost arms use the final capture.

Generate a new, nonexisting artifact explicitly:

```powershell
node tools/specular-relief-queue.mjs SOURCE.airspc NEW.airspc
```

Independent worker added `tests/specular-relief-queue.test.mjs`: 11/11 pass,
including three actual Naga modules, recursive single-ray call-closure checks,
unchanged ray/interval forwarding, all original helper bodies, NaN flags,
odd/partial tile coverage and immutable capture payload/other-stage metadata.
Combined with the preceding stepper suite: 28/28 pass, zero skips using the
explicit Naga validator. These CPU tests do not override the measured cost fail.

Final candidate SHA:
`c3012e60d51b1829e916e84f4ae1a2b10a2cd1b99dff771954c58252e0b77752`.
Original SHA:
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Local raw logs `.relief-queue-vulkan-{before,candidate,after}-20261106.log`.
Captures and raw logs are local, not shipped assets.

## Next Constraint

This rejects this bounded workgroup queue, not every persistent scheduler.
Do not sweep queue block sizes or add a global queue based on this failed arm.
Scheduling arithmetic/state/atomic costs are possible causes, not measured
attribution. Further optimization needs evidence about actual marcher work or
a materially different conservative traversal. Preserve full terrain detail,
root success policy and original image/performance gates. No production change
or deployment is warranted by this result.
