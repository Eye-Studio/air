# Tight smoothstep GPU interval component

shaders/webgpu/tight-smoothstep-bounds.mjs reuses the F32 interval core. It
intersects raw polynomial interval evaluation with monotone endpoint evaluations
and an absolute1e-5 source reserve (>gamma16*5+FTZ/F64 allowance). Endpoint
evaluation errors use interval operations separately. Outputs are not clamped.
Invalid intervals fail closed. Scope is the declared polynomial graph/model,
not arbitrary builtin implementations or compiler transformations.

buildTightSmoothstepBounds replaces exactly two known polynomial returns in
existing axis-weight and actor-mask bounds; drift/repeated instrumentation rejects.
canonicalReliefFieldShader accepts opt-in tightSmoothstep; default bytes, scalar
field, coordinate policy and full mixing functions remain unchanged.

Owned D3D12 child10372 completed0/0.853s, no GPU errors,3buffers destroyed.
1001intervals/3003actual polynomial samples enclosed;931intervals tighter than
raw interval evaluation. Full-range result retains overshoot and width<1.0001.
Tail sentinel preserved. Evidence: evidence/tight-smoothstep-gpu-20261114/gpu.zip.
Replay checks all records and source; Naga validates the isolated component.

This run does not execute the entire composed field-bound consumer, prove
visibility/image equivalence or measure paired frame time. Existing monolithic
field-bound startup/cost failures are not erased. No renderer/default/deploy
change. Next bounded actual consumer execution with this materially changed
bound, preserving source/sample and full-frame acceptance gates.
