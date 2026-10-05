# Assigned-Volume Geometric Film

Candidate checkpoint 2026-10-05. NOT a delivered puddle or a long-pour fix.

## Method And Source

`engine/water/liquid-film.mjs` defines the immutable f32 footprint specification,
film32 mixed u32/f32 parameters, f64 reference and canonical radius/work bounds.
Deposits are vec4(local x, local z, assigned volume m3, zero). Queries are
vec4(local x, local z, zero, zero). Results are vec4(thickness, dHdx, dHdz, zero).
FloorY is a validated baseline; thickness does not include it.

The compact kernel is K=4/(pi R^2)*(1-r^2/R^2)^3 inside its disk, zero outside.
Height H=sum(volume*K), with derivatives from that same scalar field.
Integral K dA=1; overlapping contributions ADD, not geometric union. Height,
gradient and Hessian vanish at the support boundary. Independent four-point
radial quadrature integrates its degree7 polynomial exactly in the CPU test.
Radius is authored, NOT calculated wetting, surface tension or spreading.
Caller must assign disjoint bulk/drop/film mass. No automatic particle projection.

`shaders/compute/liquid-film.wgsl` executes clear, validation, sampling and
publication in separate ordered passes. Status acceptance is [0,q,n,q]; bad
inputs restore the entire frozen buffer, accepted inactive tails stay unchanged.
Original f32/Kahan sampling failed nearly cancelling slopes in the 483 fixture
by 6.12e-8 to1.03e-7 against the existing unchanged tolerance. Wide coordinate,
kernel and sum arithmetic uses high/low words and fma multiplication residuals,
split pi, and division correction. This retains precision, not a wider exponent.
Multiply by displacement BEFORE division for slopes, avoiding a rejected finite
center sample with radius1e-5/volume1e20. Underflow/overflow rejects, never truncates
visits or manufactures a surface. Returned format remains f32.

`rhi/liquid-film-gpu.mjs` owns candidate/status; caller owns external inputs,
submission, frozen stability and retirement fences. Compile/pipeline scopes
close before persistent allocation, then allocation gets validation/OOM scopes.
Immutable per-encode uniforms return to caller. Failure cleanup retains retry
ownership/cause. On encode failure discard the partial encoder, never submit
after its uniform retirement. Destruction requires a caller-established fence.

## Verification

Run `node --test tests/liquid-film.test.mjs tests/liquid-film-gpu.test.mjs`:
20 pass. Includes canonical minimum radius, omitted maxVisits rejection,
f32 output range, bitwise input preservation, ABI/dispatch, aliases, OOM,
late partial encode failure and initialization/uniform cleanup retry.

Open existing browser tab at source4176/tests/liquid-film-gpu.html:
15 actual WebGPU cases passed, console/errors empty, shader normalized SHA256
17018b39baf2eccdb559a260b3004f784a97c56bfbae89f67792c8ea83a2e46f.
483 independently assigned deposits are authored fixtures, NOT a fluid snapshot.
Their maximum height/gradient error1.218e-8; ordinary fixtures<=1.897e-8.
Min-radius and volume1e20 cases have large absolute error at huge heights but
pass the unchanged relative tolerance. No claim of arbitrary exponent coverage.
Evidence: .air-agents/liquid-film-gpu-final-20261005.json/.png.

Full dirty-worktree npm test:1740 pass/40.101s; npm build passes. These are local
checks including other pending changes, not clean branch/public runtime proofs.
Cursor94cac9bb produced three scoped files220.268s/no violations; coordinator
integrated/fixed CPU admission, scope sequencing and numeric kernel. Boyle CPU
findings resolved; Singer source/focused review and slope overflow follow-up
resolved identified finding; both workers closed. Review did not perform GPU.

## Remaining Delivery Gates

Existing full sparse483Jolt pour STILL rejects at5.9s/surface5. This sampler is
not wired to ordinary Glass physics or optics. Next: GPU disjoint mass assignment
and ground classification; finite-glass clipping with normalized support;
occupied 2D film indexing; ray/dielectric interfaces and zero-coarse joint
publication; actual full pour visible volume, retained droplets, wetting/cohesion,
simulation cadence and native compilation/runtime. Do not enlarge/coarsen the
old grid or discard particles to conceal failure. Wide arithmetic GPU cost,
other vendors and native agreement remain unmeasured.
