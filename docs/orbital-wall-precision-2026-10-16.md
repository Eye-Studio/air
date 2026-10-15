# Orbital wall intersection precision

## Defect And Implementation

Actual GPU testing of `intersectOrbitalTorus` found up to 0.120117m error near
the roof at grazing incidence. `orbitalIntervalHit` previously classified the
surface with `length(orbitalProfile(p)) - radius`, rounding away the small wall
distance. Its 1mm early surface acceptance could also become a much larger
ray-distance error. This is a verified numeric defect, not proof that all of
the user's distant-rib screenshot artifacts had this cause.

`shaders/webgpu/ray-intersections.js::orbitalSurfaceResidual(o,d,t)` is a
sign-only predicate for the torus interior, evaluated from the ray parameter:

- Compute `r-abs(y)` with FMA before rounding the absolute hit coordinate.
- At that height, select the inner or outer horizontal circle by radial side.
- Evaluate its rebased circle polynomial with FMA, not `rho-R` then length.
- Near the equator rationalize the section sagitta as `y*y/(r+sectionRadius)`
  and preserve `o.x-side*r + d.x*t` before adding that small correction.
- Negative means inside, positive outside. Magnitudes are not distances and
  must not be used as sphere-tracing steps or derivative estimates.

The existing interval solver uses that sign for start/minimum/bisection tests,
removing approximate 1mm early acceptance. Limits, 24-iteration maximum,
ray-distance convergence, tube radius and resources are unchanged. No new
passes, samples, uniforms or buffers. The independent closest-point slope is
unchanged. This does not solve secondary-ray differential propagation.

Independent Codex review found an exact-cap tangent missed by strict sampled
minimum acceptance: o=(-126,125,1), d=(1,0,0). Expanded GPU cases also found a
near-cap thin section missed at a remote 13,141,844m intersection. Horizontal
ray sections (d.y exactly zero) now solve their two concentric circles directly,
using stable quadratic roots, including the collapsed circle at abs(y)=r.
No arbitrary surface epsilon is restored to hide the missed tangencies.
Follow-up independent review found discriminant cancellation at cap origins
x=+/-1e-6m, z=-20000m, d=(0,0,1): one false hit and one3.625m error. Planar
discriminants now factor the difference between radius and line distance,
using a rebased determinant and rationalized `norm-abs(d.z)`; storing a huge
quadratic coefficient no longer erases the tiny radial clearance. Two added
analytic cap references use `-x*(2R+x)` independently of that factorization.

## Reproduction And Evidence

`native/tools/orbital-wall-query-fixture.mjs` extracts the actual production
intersection closure. Its independent f64 exact-torus SDF sphere tracer takes
conservative 0.85-distance steps, up to two million offline iterations, and
fails rather than silently dropping an unconverged case. This slow oracle is
not runtime code. It rounds inputs to f32 and accounts for direction norm.

160 rays cover inner floor, centreline, outer wall, roof, an outside origin,
eight directions and four azimuths. Another36 analytic horizontal cases cover
positive/negative caps and adjacent f32 heights, nonzero z1/300/20000m and both
radial directions. These use exact planar-circle references, not SDF tracing
near tangencies. All hit/miss decisions and ray-distance
errors are checked with `max(0.002m, expectedDistance*3e-7)`, not a widened gate.

```powershell
node native/tools/orbital-wall-query-fixture.mjs .air-agents/wall-fixed
native/target/debug/water-surface-status-probe.exe .air-agents/wall-fixed dx12
native/target/debug/water-surface-status-probe.exe .air-agents/wall-fixed vulkan
node native/tools/orbital-wall-query-fixture.mjs .air-agents/wall-negative --length-residual-negative
native/target/debug/water-surface-status-probe.exe .air-agents/wall-negative dx12
```

Use unused prefixes. `--diagnostic` writes actual/expected/error/tolerance
instead of acceptance words and is deliberately NOT a passing acceptance mode.
Original unmodified shader FAILED word25, with diagnostic worst error0.120117m.
Final candidate PASSED792golden words (198cases) each DX12/Vulkan on3060Ti/617.42.
Replacing only the predicate with the old rounded-length sign really FAILED
word25. Removing the planar branch independently FAILEDword656. An
uncompensated planar discriminant independently FAILEDword641. Both an
intermediate compensated-length and rounded-circle approach
also failed; neither is accepted as the fix.

Selected full suite1112PASS/1SKIP/0FAIL; pass assembly and Cargo/Naga passed.
Historical reflection projection hashes are NOT repinned: their test removes
only the new helper and restores frozen pre-change interval and torus functions
from `tests/fixtures/orbital-interval-before-ray-residual.wgsl` and
`tests/fixtures/orbital-torus-before-planar-query.wgsl` before comparison.
Unrelated water WIP is excluded from the scoped release.

## Open Acceptance

Codex Ohm reviewed the current bounded source after both reported defects were
addressed: no additional actionable findings. This is source review, not an
independent GPU rerun. Oblique planar grazing, nonhorizontal near-cap rays and
arbitrary exterior origins are not exhausted by the current grid.

No fresh rendered scene image, frame-time/M4 result, or production deployment.
The browser active-URL safety blocker was not bypassed. Tests here prove the
specified numeric query cases, not every tangent/remote ray or full optical
transport image. Native Cargo proves compilation, not native rendered parity.
