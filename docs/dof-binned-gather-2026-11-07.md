# Source-Coherent Binned DOF Gather

Successor to the rejected operator in `dof-impulse-quality-2026-11-07.md`.
This fixes its measured energy/width/location defects but is NOT yet routed in
the ordinary browser/native game or declared complete bokeh/platform parity.
The existing producer/reducer/composite sources and old baseline stay unchanged.

## Actual Method And Contracts

`shaders/webgpu/ray-dof-binned-gather.js` exports a separate factory with the
same seven gather bindings/16B packet. Half-resolution per-eye planes, source
CoC units FULL-resolution pixels, maximum32, input/output subresources disjoint.
It never samples color mips: only radius max levels determine source support.
The current centered/radial projection is unchanged, not asymmetric XR.

Near proposals use six radius bins ending1/2/4/8/16/32. The extra first split
covers producer transition radii just over0.5; the proposed initial2px bin could
otherwise put every aperture sample outside that small positive footprint.
Bins bound proposals; they do not quantize the source's own radius. For each
of four explicit bilinear source texels, bin membership and own radius determine
the accepted aperture rings and weight BEFORE any color/coverage combination.

Every aperture ring is an antipodal pair. For P pairs and source/proposal ratio
r/R, the accepted count is clamped floor(P*min(1,r*r/(R*R))+0.5). Both admission
and normalization use this SAME integer pair count. It prevents trigonometric
sqrt/cos/sin roundoff from rejecting a ring that the normalizer counted. Each
accepted contribution is normalized by the actual finite paired operator,
not a continuous disc-area estimate applied to a low-sample quadrature.

The first implementation used per-pixel Noise rotations and still varied
spatial energy by8-12% over16frames. Noise now rotates a frame-wide aperture,
remaining stochastic over seed/frame without assigning a different operator to
every receiver of a constant-radius surface. Source-pattern motion/temporal
quality is still a separate gate; do not label this temporal accumulation.

Count density grows with projected aperture area; caps remain16/8/32 for the
three methods, even count>=4. A symmetric two-point-per-axis reconstruction
footprint fills sample spacing without snapping a highlight to coarse mip
cell centers. Each reconstructed near tap still evaluates every source's own
radius before mixing. Far uses paired centered LOD0 reconstruction too; its
varying-depth visibility has not been established by the isolated tests.

Raw near coverage is NOT clipped in this gather. Final composition's existing
overflow handling is separate; raw operator energy is tested before that step.
No privileged sharp central sample, scene trace or recursive transport closure.

Review found a producer/consumer quantization boundary: true radius~0.5002
has positive coverage but may store as binary16 radius0.5. The consumer now
admits stored0.5; zero coverage is owned by premultiplied source values, not an
inexact radius threshold. The existing relative support allowance is retained.

## Executed Evidence

Final exact source SHA
`805c7e7b49219791c3edc1c233acd7ca1a19477e77be46ee00e11b7d16a8aff7`.
Four serialized owned D3D12 jobs use existing6GiB/120s/4GiB-free/256MiB guards.
No driver/security/TDR/counter changes. All jobs terminated; error lists empty.

- Impulses: job26620 exit0/0.751s total job time. SAME21case/126frame fixture,
  SAME acceptance budgets as the rejected baseline, no threshold relaxation.
  Small-source mixed energy7.996617..7.996865 from8 (error~0.04%), RMS exactly
  equals same-mode isolated0.927073..0.928922half pixels. Old mixed energy was
  5.089844..6.724971 and RMS9.043..10.489. Centroid shift is near floating/storage
  precision, not the old2-5half pixels. Complete mean readbacks and every frame:
  `docs/evidence/dof-binned-impulse-20261107/`. Assessment passed:true.
- Constants: job25608 exit0/0.800s total.15cases across all methods include
  focused/near/far/partial coverage AND stored radius0.5 with positive alpha
  1.1920929e-7. Strict tolerance2^-25 rejects silently dropping those values.
  Omitted dispatch preserves poison. Evidence `dof-binned-constant-20261107/`.
- Full chain image: job14476 exit0/0.911s total. Exact shared prefilter, five
  mip reductions, new gather and existing composition run on the SAME128x80
  controlled scene/camera/exposure. Outputs finite, original alpha and separate
  faint-HDR case pass. Evidence `dof-binned-image-20261107/`; PNG derives from
  complete raw GPU output, not synthesized art. Manual inspection: focused
  blue rectangle remains sharp; blur is centered and source-color coherent.
  Finite-sample structure remains especially in Noise/Multiply, not a final
  pointwise bokeh-shape/real-scene quality acceptance.
- Cost: job23088 exit0/0.657s total. Actual timestamp-query API, NOT wall time.
  One gather over480x270 half-resolution constant planes with CoC24: near medians
  Multiply0.524ms, Noise0.328ms, Smooth0.918ms; mixed0.524/0.328/0.983ms.
  Far medians~0.033-0.066ms, close to timestamp granularity. Each cohort12draws,
  first2discarded; baseline/candidate/baseline brackets retained in
  `dof-binned-cost-20261107/`. These timestamps are visibly coarsely quantized;
  some short intervals equal zero. Initial tool incorrectly rejected equal
  endpoints; it now accepts equal timestamps but never substitutes CPU time.
  Do not infer tight relative speedups from sub-quantum baseline drift.

The previous cheaper gather is numerically wrong, not a valid quality target.
New near processing is materially more expensive, though this controlled
component remains under1ms. This is NOT total DOF cost, whole-game FPS, shader
compile time, GPU power/thermal stability, native Vulkan/Metal or mobile cost.

`tools/dof-scatter-reference.mjs`, implemented by the independent Codex worker,
supplies a bounded CPU source-scatter reference using symmetric8x8 receiver-cell
quadrature. Stencils normalize BEFORE screen clipping; border energy is lost,
not renormalized. Selected RGB is independent of alpha. It is a discrete
reference, not exact circle integration or surface visibility. Current GPU
radial moments are within20% of this independent disc reference; exact pointwise
shape/isotropy is NOT proved by that loose radial-moment check.

## Remaining Admission Gates

Test translations/2x2 phases, bin boundaries, radius variation and partially
occluding near sources; current fixture primarily uses integer impulses with
uniform coverage and one radius step. Check receiver/source depth visibility
and post-composition energy, not only this linear operator. Noise needs actual
motion/temporal inspection; current image has only seed0.

Then connect demand-only per-view owners AFTER atmosphere/character/rigid HDR,
BEFORE existing optics. Off must compile/allocate/dispatch nothing. No double
old outputDof or Smooth post-DOF. Preserve original HDR meter/history metadata;
implement resize/re-entry/fenced disposal and both browser/native shared sources.
Measure the full chain and ordinary scene images/FPS, then selectively release.
Do not promote the whole research branch or call the global project goal done.

Checks:46focused optics/metric/reference/retained-GPU tests PASS. Existing11
ordinary shader assemblies pass unresolved-function checks; this is NOT native
Naga/export coverage for the new unregistered binned module. No ordinary window
or browser visual/FPS acceptance and no new production deployment are claimed.
Full existing Node suite also completed exit0 with concurrency2/dot reporter;
the newly added retained-binned test file was run separately in the46test batch.
