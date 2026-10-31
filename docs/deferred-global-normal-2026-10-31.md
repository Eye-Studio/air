# Deferred Global Normal Candidate

## Scope And Status
Tools-only, defaults unchanged. No GPU equality/cost/image/native acceptance
or deployment. This candidate eliminates discarded normal work, not the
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

## Evidence And Next Gate
Coordinator reviewed the transform and reran four focused tests successfully.
1344mocked branch cases preserve returned values and non-normal query order,
including miss/masked/closer terrain/ties/disabled relief/sphere fallback;
discarded normals no longer execute. Four actual Naga validations cover
dry/wet x clear/cloud. This is branch/source evidence, NOT GPU execution.

Next: original/candidate actual GPU body-query output equality with distinct
normal sentinels and omission/ownership controls; then actual normal-work
attribution/total cost using real relief+explicit-patch data. Do not infer a
speedup from the mocked invocation count, nor promote before image and cost
checks. The full requested goal remains open.
