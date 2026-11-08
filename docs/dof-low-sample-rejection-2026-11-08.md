# Low-Sample Optical Reconstruction: Rejected

## Decision

The user's displaced sphere/shadow screenshot matches the ordinary sparse
screen-space gather, not multiple physical camera exposures. Default
`rhi/webgpu.js` uses `outputDof`; layered reconstruction still requires a QA
query option. `shaders/webgpu/ray-finish-entry.js` averages a sharp center with
3 translated taps (Multiply), 1 random tap (Noise), or 16 taps (Smooth).
Rounded pixel offsets and insufficient footprint integration leave visible
translated contours. This was already known; the screenshot is not a new fix.

Do NOT replace that path with the low-sample candidate below. It is also not
accepted. No shipping/default route, menu method, native bank or deployment
changed in this milestone. The full project goal remains active.

## Implemented Scope

- `optical-sample-moments.mjs`: four F32 planes, Welford RGB mean/M2,
  mean primary CoC, sampled unit-normal/log-depth mean, material/sky fractions.
  Only actual physical samples count; absent demand clears before source reads.
- `aperture-radial-strata.mjs` under shader and render layers: an opt-in sampler
  with an independent radial-area stratum for each sample. Canonical sampling
  is unchanged. Restoring just the known sampler body reproduces all 17
  canonical transport modules exactly; no other transport change is admitted.
- `optical-variance-filter.mjs`: three bounded 5x5 a-trous passes, steps1/2/4,
  fixed sampled distribution guides and RGB dispersion. Focused pixels copy
  the physical mean exactly. No history or final HDR cache reuse.
- `optical-spatial-variance.mjs`: an isolated two-pass, centered 7x7 dispersion
  bootstrap using geometry/class/depth weights, without a radiance edge weight.
  Its separate texture is an uncertainty proxy in M2-like units, NOT physical
  M2, a confidence interval or an unbiased estimate. It never enters accumulation.
- `tools/optical-low-sample-gpu.mjs`: actual full Lab transport, fresh sparse
  4/8 lens samples, independent raw sample/Hit0/Hit2/Hit3 capture, fixed32-sample
  preparation, component timestamps and raw/filtered image comparison.

The existing finite-planar candidate is used outside selected demand only;
fallback is never counted in physical means. Inputs/reference are authenticated
from `planar-layer-images-qualified-20261108/downward`. Dense64 is a finite
sample reference, not a converged ground truth. CPU reads/copies, fallback
construction, presentation and the rest of the game are not timing intervals.

## Actual Results

RTX3060Ti/D3D12, 512x320, downward camera, 48,000 selected pixels. Both captures
finish with exit0, no validation/uncaptured errors and disposed host/transport.
All raw samples, physical means, M2 and guides are byte-identical between the
empirical and spatial-proxy captures. No candidate tuning/reheating follows.

| Samples | Raw full-HDR RMSE | Empirical filter | Spatial proxy filter |
| --- | --- | --- | --- |
| 4 | 1.429378 | 1.192366 | 1.136250 |
| 8 | 1.027537 | .872106 | .829030 |

The spatial candidate still has maximum HDR component error43.0182/22.0412.
Across selected physical means, red-channel sum drops43,697.485->41,528.317
at4 samples (~4.96%), and43,436.513->42,573.573 at8 (~1.99%). Green/blue also
lose energy. A positive row-normalized filter is NOT globally energy conserving.
Manual inspection of the actual PNGs still shows reflection noise and a
physical/post boundary. Lower aggregate RMSE does not pass the image gate.

Warm component trace+moments totals are approximately13.4ms/24.9ms for4/8,
plus .33/.26ms spatial reconstruction in this single capture. These exclude
stated work, have a65,536ns timestamp quantum and are NOT whole-frame FPS,
an A/B/A speedup, a native claim or acceptable total runtime cost.

Before the retained radial control, a quarter-turn4-sample probe at[412,149]
produced four similar red values54.40625/53.8125/54.1875/54.75, yet their mean
was46.142 away from dense64. The quartet shares a random radius: tiny empirical
within-group spread is not reliable uncertainty. Radial stratification alone
also did not pass image quality; do not sell its distribution test as that proof.

## Reproducible Evidence

`docs/evidence/optical-low-sample-rejection-20261108/{empirical-down,spatial-down}`
contains216 indexed artifacts,100 new gzip blobs/24,028,318 stored bytes plus
authenticated prior references. It retains every actual4/8 sample, guides,
full-F32 means/M2, bootstrap proxy, final HDR/PNG, raw timestamp pairs and exact
executed transport/filter sources. Original capture gzip hashes are provenance;
archive indices separately authenticate repacked stored and raw bytes.

`tools/pack-optical-low-sample.mjs` validates captures and bounds cumulative
retention to2048 artifacts,256MiB input,512MiB decoded and128MiB new stored data.
`tools/verify-optical-low-sample.mjs` independently batch-reduces all selected
physical RGB, normalized normals, log depths, CoCs and class fractions.
Guide error <8e-7, fraction error <6e-8, radius error <4e-6. Selected count must
equal4/8 exactly; empty/duplicate cohorts and forged count lanes reject.

`tests/optical-low-sample-evidence.test.mjs` additionally authenticates all
artifacts, compares independent F64 weighted-online proxy witnesses against
the actual two-pass GPU result, verifies stored lenses, and recomputes reported
HDR RMSE/max and energy sums from retained buffers. Successful execution is
explicitly separate from the rejected quality/performance/ordinary gates.

Validation: full Node run5278pass/38skip/0fail (110.8s); the subsequently
strengthened receipt suite6/6 independently adds count-forgery rejection and
raw-buffer metric/energy recomputation. Shared Pro pass assembly passes.
No Cargo generation overlapped Node tests; no new bank/build is claimed.

## Next Action / Limits

Do not tune combined-HDR filter gains again. Primary CoC cannot simultaneously
describe focused floor texture and defocused virtual reflection radiance.
Continue from the already implemented finite planar source split: preserve
per-contribution radiance and optical guide depth through reconstruction, then
add contributions. Unsupported curved/rough/refractive paths need explicit
handling, not a larger mask or a max-depth substitution on composed HDR.

Browser Use remains unavailable; no ordinary browser image/console/FPS claim.
No native image, motion/temporal, Earth/water/XR acceptance. These unregistered
modules do not establish three distinct accepted bokeh methods. No new web
build or Cargo bank validation is claimed by this isolated QA work.
