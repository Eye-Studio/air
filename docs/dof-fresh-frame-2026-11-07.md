# Fresh Optical Frame Diagnostic

## Result And Decision

The new check renders fresh shared scene visibility and five-stage Direct for
each aperture point. It does not reuse three retained HDR frames. The sampled
implementation agrees with independent CPU camera rays and an independent
F64 radiance average. Nevertheless, sixteen aperture points visibly produce
shifted object copies; sixty-four reduce but do not remove finite-sampling
structure. The existing split screen-space candidate is continuous but fails
occlusion/background reconstruction in this scene. Neither is promoted.

This closes a diagnostic gap, not the user's bokeh bug. No ordinary activation,
deployment, game FPS, complete light transport or native acceptance occurred.
Do not keep raising full-scene aperture sample counts as a runtime fix.

## Scene And Methods

`tools/aperture-frame-reference.mjs` authors a 96x64 camera, aperture diameter
1.5m, spherical focus distance 4m, three differently colored opaque spheres,
finite plain floor box and fixed headlamp. World/atmosphere/cloud/water/line
lighting are disabled. This exaggerated aperture stresses overlap; it is not
a claim about typical player camera settings. No character, indirect light,
reflection or late raster is present.

`tools/helpers/aperture-frame-fixture.mjs` creates explicit bindings and
compiles shared sampled visibility and five sampled Direct stages. Every
sample owns an immutable optical packet. Reused primary buffers, compact
scratch and HDR are consumed in visibility -> Direct -> integration order.
Central HDR and depth are copied together before any off-center sample.

`tools/aperture-frame-gpu.mjs` composes that fixture with the frame-local
integration owner, using sixteen and sixty-four runtime disc points. The
separate reference uses unadapted canonical visibility/Direct with entry
directions from CPU camera geometry and camera XYZ shifted to each lens point.
Only camera XYZ changes; authored lights and all other uniforms remain fixed.
Reference output for every lens is retained, then averaged independently in
CPU F64. A 256-point independent sunflower sequence gives a finite reference,
not an exact continuum or demonstrated converged quality oracle.

The same sharp HDR/depth also pass through the existing coherent split owner.
No post optics, resampling, history or display filter is added to conceal
either candidate's output. Previews share one fixed Reinhard/sRGB conversion.

## Retained Evidence

`docs/evidence/aperture-frame-20261107/index.json` pins 47 GPU artifacts and
nine current optical/fixture source snapshots. Large raw HDR buffers are
losslessly gzip-compressed; pins retain both raw and stored hashes.
Source snapshots preserve run-time bytes; comparison with a checkout permits
only CRLF/LF conversion. Numeric artifacts retain strict raw-byte equality.
The actual D3D12 final run completed in 3.646 seconds inside the existing 6GiB/120s job
and artifact limits. Sources and outputs are archived by
`tools/pack-aperture-frame-evidence.mjs`, not hand-edited.

Linear-HDR absolute error, RGB only:

| Comparison | Mean | P99 | Maximum |
| --- | ---: | ---: | ---: |
| Same 16 points: sampled vs CPU-ray/F64 average | 0.00013239 | 0.00080872 | 0.00097656 |
| Runtime 16 vs independent finite 256 | 0.03837542 | 0.17520809 | 0.30815342 |
| Runtime 64 vs independent finite 256 | 0.01714016 | 0.09190488 | 0.16073751 |
| Screen-space split vs independent finite 256 | 0.08163895 | 0.33131385 | 0.76003438 |

All primary distances agree with independent double-precision sphere/finite
box intersections within the stated absolute+relative tolerance. There are
2980 sphere identity witnesses and zero identity mismatches. The bounded
same-point radiance disagreement is measured, not attributed separately to
F16 integration, CPU-ray rounding or shader lowering by this diagnostic.

Final run wall time including JS encode, submit and readback was 9.446ms for
16 samples and 15.638ms for 64, at ONLY 96x64. These numbers are NOT GPU
timestamps, comparable microbenchmarks, game FPS or screen-resolution cost
estimates. The split owner wall measurement includes its own different work
and is not evidence of a speed ranking. No performance gate is accepted.

## Verification And Next Gate

`node --test tests/aperture-frame-reference.test.mjs tests/aperture-frame-evidence.test.mjs`

Eight tests verify raw/stored/source pins, independent re-averaging of every
reference sample, exact reproduction of reported errors, analytic geometric
checks and PNG-to-HDR consistency. The image errors and false acceptance flags
remain strict; a green execution result does not turn this into a visual fix.
Full Node suite: 4647 passed, 38 skipped, zero failures (95.49 seconds).
Only QA tools/tests/evidence and knowledge changed in this milestone; ordinary
runtime modules and generated native shaders remain unchanged.

Next work must use this fresh overlapping-scene image, not return to point
impulses alone. A runtime replacement needs bounded reconstruction plus real
hidden visibility where necessary, all required light contributions, and a
screen-resolution frame budget. An extra peeled layer or a lower sample
count is not presumed sufficient. Keep ordinary, native and XR activation
behind those gates. The full project acceptance goal remains unchanged.

## Professional Baseline Boundary

AMD's official [FidelityFX Depth of Field documentation](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/depth-of-field/)
describes tile classification and MIP-based ring merging to reduce work, but
explicitly approximates occluded near-field backgrounds using surrounding
samples. It is a useful efficiency baseline, not evidence that a single color
buffer can recover physically correct hidden radiance. Do not silently replace
the user's true visibility requirement with that approximation or assume a
direct port passes the overlapping-scene gate.
