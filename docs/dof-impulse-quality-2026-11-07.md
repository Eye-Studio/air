# Layered DOF Impulse Quality: Rejected

The candidate from `dof-layered-gather-2026-11-07.md` is NOT admitted to ordinary
browser/native rendering. Its prettier image and constant-field gates do not
establish correct bokeh energy, width or location. The production runtime is
unchanged89c527150; full project goal remains active and incomplete.

## Method And Actual Evidence

`tools/dof-impulse-gpu.mjs` executes the exact current gather WGSL over supplied
64x64 half-resolution mip textures. Near/far radii2/8/24 are measured in FULL
resolution pixels. An isolated red impulse has raw energy8 at(30,32). The
mixed case adds a blue impulse at(38,32), and a radius discontinuity from2 to24
at x34. Uniform source coverage1 separates radius/color behavior from unknown
background reconstruction. CPU-built mip inputs use exact2x2 means for color
and maxima for radius; this is isolated gather execution, NOT another dispatch
of prefilter/reducer/composite or a physically occluded scene reference.

All three methods run. Noise uses the mean of16 independent shader seeds;
other methods are deterministic single frames. All21case results derive from
126 complete real GPU readbacks. Initial targets contain NaN poison; every
active component must be finite/nonnegative after dispatch. The new tool did
not perform a separate omitted-dispatch trial; prior gather constant-field
and complete-chain fixtures already retain that separate control.

Owned D3D12 job12180 exited0,0.778s total job time, not shader-only compile or
frame time. Existing6GiB/120s/4GiB-free/256MiB-artifact guards were used, no
driver/counter/security changes. Validation/device error list is empty.
WGSL SHAeb7aa8ba9bedb080d08dd854e4bb6b29d9346cde15a4a5bf5a5c2b62802bae0b.

Evidence `docs/evidence/dof-impulse-20261107/` retains exact shader, actual report,
logs and every raw frame in lossless gzip form. Compression and quality
assessment were added AFTER the original run from those untouched raw bytes;
the shaders/fixtures/dispatches were not rerun merely to alter storage/reporting.
Future runner invocations write compressed frames and assessment directly.

`tools/dof-energy-metrics.mjs` independently measures selected-channel linear
mass, peak, centroid, center-relative second moments/RMS and all nonzero pixels.
It uses no display tone mapping, intensity cutoff or extra alpha multiplication.
The Codex specialist implemented only that helper and its five unit tests;
coordinator reviewed it and owns the actual GPU fixture/assessment/integration.

## Results

Small source alone, full CoC radius2:

| Mode | Energy | RMS (half pixels) |
| --- | ---: | ---: |
| Multiply | 8.000000 | 0.921213 |
| Noise,16frame mean | 7.967773 | 0.930051 |
| Smooth | 8.000000 | 0.921213 |

Same small source beside the large-radius field:

| Mode | Energy | Loss | RMS (half pixels) |
| --- | ---: | ---: | ---: |
| Multiply | 5.089844 | 36.38% | 9.459151 |
| Noise,16frame mean | 6.724971 | 15.94% | 10.489070 |
| Smooth | 6.275460 | 21.56% | 9.043025 |

The small source gets the width of the unrelated large-radius field. Its RGB
was averaged into mips before the maximum radius was used for area weighting.
The input radius is not enough to recover each mixed source's original kernel.
Joint coverage clipping may also affect energy; this run does not isolate each
contribution or establish one exclusive cause for the measured loss.

The isolated radius24 case also moves the red centroid: Multiply to
(28.488281,34.998505), Noise mean to(27.137128,35.860032), Smooth to
(28.759012,33.846220), from(30,32). Coarse box-mip phase and asymmetric sparse
sample patterns both need elimination/isolation; no one-cause attribution from
this experiment alone. Far isolated cases show the same location defect.

## Acceptance And Next Correction

`tools/dof-impulse-acceptance.mjs` is separate from execution success. Project
budgets: energy error<=5%, centroid error<=1half pixel, mixed small-source RMS
<=1.25times same-mode isolated RMS +0.25half pixel, complete21case/mode matrix.
These are explicit engineering budgets, not a claim of a physical gold image.
The retained `assessment.json` is complete but **passed:false**; source tests
reconstruct all means/metrics and that failure from complete raw frames.

Independent reviewer recommends source-radius proposal bins ending2/4/8/16/32,
with each bilinear source texel's OWN radius/bin/distance/area weighting applied
before combination. Bin endpoints bound proposals, not quantized output CoC.
Use antipodal samples and centered reconstruction rather than coarse color
mips; do not compensate by stronger blur or another arbitrary LOD setting.

Before integration, compare to independently normalized discrete source-scatter
kernels, multiple translations/2x2 phases/bin boundaries, constants and borders.
Check raw energy before any coverage clamp and again after composition. Then
measure full-chain cost: binning/explicit texel evaluation may be expensive;
correctness does not automatically satisfy the performance requirement.
Near-surface depth ordering, hidden background and asymmetric XR remain open.

Verification:36focused DOF/metric/source/retained-GPU tests PASS, including an
explicit assertion that this complete baseline's QUALITY assessment FAILS.
These passing diagnostic tests are not bokeh admission. No unchanged production
bundle/native build, deployment or additional GPU sweep was run for this
diagnostic-only change; ordinary runtime sources are untouched.
