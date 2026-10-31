# Deferred Global Normal Candidate

## Scope And Status
Tools-only, defaults unchanged. CLOSED for performance promotion after the
actual reference/candidate/reference scene gate below. No deployment or native
acceptance. This candidate eliminates discarded normal work, not the
closed nearest-body solver cap, header cache or a different shading model.

`globalReliefNormal` evaluates the composed height field four times for its
existing cell-scale stencil. Full body intersection currently computes this
normal before root masking and explicit terrain ownership can discard it.
Explicit terrain already provides a triangle normal.

## Implementation
`tools/candidates/deferred-global-normal.mjs` changes ONLY
`intersectGravityBodyHit` in SpecularExpand. It runs the original distance
solver with unchanged bounds, preserves masking and explicit terrain query
order/tie comparisons, and computes the original global normal at the same
`ro + rd * sphereT` only when that result owns the final normal. Equal-distance
explicit roots still leave the original global winner. No analytic-gradient
substitution, altered height field or nearest-root bracket.

All other graph files, bodyDistance/Result ABI, distance-only wrapper and
canonical solver/normal functions remain byte-identical. Strict source pins
reject drift, duplicate functions and reapplication. There is no RHI toggle,
compiler scheduling or native host installation.

## Source Evidence
Coordinator reviewed the transform and reran four focused tests successfully.
1344mocked branch cases preserve returned values and non-normal query order,
including miss/masked/closer terrain/ties/disabled relief/sphere fallback;
discarded normals no longer execute. Four actual Naga validations cover
dry/wet x clear/cloud. This is branch/source evidence, NOT GPU execution.

## Actual GPU And Scene Gate
`tools/deferred-global-normal-fixture.mjs` and
`tests/deferred-global-normal-gpu.html` ran 1344 actual GPU branch cases.
All eight output words matched expected values for reference, candidate and
the two negative controls. Reference/candidate hit differences were zero;
omitted-normal and wrong-owner controls differed by 162 and 54 components.
Normal invocations were 288 versus 54. External geometry/height queries are
stubs: these counts are not a performance result. Independent result/readback
poison, completion markers and error-scope checks passed; errors were empty.

Full-scene fixed `planet-shadows` reference/candidate/reference used the same
device and three sequential scene leases. Each arm submitted 240 frames with
120 GPU timestamp samples, no background/framegen skips or truncated queries.
Actual relief, explicit terrain and four prepared photo layers remained active.

| Arm | Whole GPU Median ms | SpecularExpand Median ms |
| --- | ---: | ---: |
| Reference | 47.251456 | 8.192000 |
| Candidate | 46.989312 | 7.995392 |
| Reverse reference | 46.989312 | 8.192000 |

Candidate equals the reverse baseline in whole-frame time: NO useful total
improvement established. Do not repeat unchanged or promote as an FPS fix.
The 848x832 display ROI at x0/y256 matched exactly in both comparisons
(2116608 RGB components). This is not HDR, moving-view, native or global
quality acceptance. Stage profiling and unlocked GPU clocks were used; no
hardware-clock sampler ran. These are GPU timestamps, not foreground FPS.

Evidence: `docs/evidence/planet-regression-isolation-2026-10-30/`, files
`deferred-normal-*` (reports, settings, screenshots, ROI and scoped logs).
The active top-level application cohort was c2ce0f55462b4a6660dda8a61719f9bf0b27d022,
verified byte-identical to the clean candidate. Destination build-info b441
does NOT identify this QA run. Unhashed scene resources/services remained
destination-owned, so this is not a fully frozen asset cohort. The recorded
start loader predates added bundle-verification guards; those future guards
were tested separately, not claimed as executed in this scene run.

Focused candidate/fixture/host tests: 12 PASS. Stager provenance tests: 10 PASS.
The final scene exited to menu, errors empty; no GPU burst controls remained.
The full original goal remains open. This tools-only work changed no defaults.
