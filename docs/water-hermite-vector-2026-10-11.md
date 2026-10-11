# Coherent Hermite Sampling

Standalone engine checkpoint. This document does not accept the Lake feature.

## Sources And Invariants

`engine/water/ripple-hermite.mjs` implements CPU f64 bicubic cells and shared
binding-free WGSL. Jets are `[height, dx, dz, dxz]`, corners00/10/01/11. CPU
sampling also returns Hessian. Arbitrary jets share C1 seams; patch taper is C2
and uses product derivatives. Bernstein bounds cover the interpolant, which
can have greater curvature than the original sine spectrum; input-error pads
and the integration's taper must be included separately.

WGSL contracts four fixed coefficient rows against the x basis once, reuses
those rows for height and z derivative, and computes x derivative against its
derivative basis. No dynamic nested corner loops or three repeated tensor sums.
This is the same polynomial, not bilinear normals or normal-only noise.

## Reproduction

`node --test tests/ripple-hermite.test.mjs tests/ripple-hermite-vector-fixture.test.mjs`

`node tools/ripple-hermite-vector-fixture.mjs <fresh-output-prefix>` then
`native/target/debug/character-skinning-probe.exe <prefix>.wgsl <prefix>.json`.
Executor label says skinning, but this is an actual generic compute test, NOT
gameplay/character/FPS evidence. Use `--negative` with a different fresh prefix.

RTX3060Ti/NVIDIA617.14/Vulkan:512 arbitrary rectangular cells/2048 outputs PASS,
max error2.38418579e-7 against f64 CPU oracle at unchanged1e-6 absolute tolerance.
Includes all cell edges and arbitrary mixed derivatives. Wrong z divisor
negative compiles then FAILS at word2, error0.0478188. Original input and oracle
are unchanged by negative mutation. Candidate complete producer+reader also
passes332085 words, max1.24797225e-7 including66049 component-padding flags.
Evidence under `.air-agents/evidence/hermite-vector-*20261011*` and
`ripple-field-vector-20261011*`; these generated reports are not source assets.

The full current candidate host suite1210PASS/3 GPU skips and14-module Naga
graphics-only check PASS. No default-Jolt/native/game/M4 acceptance follows.

## Runtime Boundary

Selected runtime `perf-web-release/gl`, app9a2c9c75e9/charactera43f38d86f built
and loaded in existing IAB2/tab19 once; live compiler is warming reflection
pipelines. Final actual image/time are pending when this record is written.
Earlier nested reader candidate17.30ms vs14.55ms was rejected. Standalone math
checkpoint may be committed independently; unfinished scene/RHI integration
must not be silently swept into that commit or deployed as completed water.

Visible ripple amplitude/footprint, ordinary transparent Lake, realistic
underwater transport, breaking storm/shore waves, spray/wetness and platform
parity remain open. Four coarse gravity bands are still not a storm solver.
