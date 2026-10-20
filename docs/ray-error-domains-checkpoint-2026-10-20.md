# Ray Error-Domain Source Checkpoint

Standalone policy and CPU tests only, based on clean776f578c. No scene/presentation
integration, shader registration, packet ABI change or game deployment.

shaders/webgpu/orbital-ray-error-domains.mjs separates the current stored-ray
query-contact budget from a fixed-direction reference-path positional bound.
Reference state0 is a current finite bound; state1 is OPEN, retaining the last
known scalar rather than claiming it bounds the new path. No value is reset.
A valid numerical budget can admit ATTEMPTING a query while the reference is
OPEN; it never proves a first root, optical ordering, radiance or ideal path.
Callers must retain work on invalid status and track uncertified contributions
explicitly before using this policy in actual transport.

Bound propagation requires independent geometric amplification admission and
supported scalar domains. Nonnegative normal operands plus two successor ULPs
cover multiply/add or contracted FMA rounding. Zero remains zero. Subnormal,
nonfinite and invalid numerical operands are rejected, not silently flushed.
An output may exceed the next-step reference domain; the following transition
then becomes OPEN, retaining that last bound. Query error is not enlarged.

The dirty primary independently ran this EXACT shader primitive on RTX3060Ti
Vulkan/DX12:2193cases per backend, including2184actual stored contacts plus9
state controls.896source contacts had reference error>5mm but current numerical
contact budget<=21.676um. This is scalar/contact evidence, not restored rays or
an integrated scene. Recoupled-query negatives failed both; strict raw checks
reject old downward-rounded bounds. GPU fixtures/readbacks and engine-specific
experimental work remain outside this clean checkpoint.

Four CPU tests validate OPEN retention, domain crossing, outward recurrence and
invalid/subnormal rejection. Whole clean Node suite1227PASS/3skip and web build
PASS. No full native/Metal/image/FPS acceptance follows.
Normal game rendering remains unchanged. Do not enable uncertain transport by
merely swapping an old error guard: packet-domain versioning, both errors,
uncertified-flux ownership and independent root/material tests are still needed.
