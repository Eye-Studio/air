# Local Diffuse Sky Radiance Field

## Shared Method

`shaders/webgpu/diffuse-sky-field.mjs` provides resource-free WGSL functions
for an upper-hemisphere RADIANCE field, not irradiance, visibility or ambient
fill. The64x32 RGBA32F candidate occupies32768bytes. Horizontal nodes are
periodic azimuth; vertical nodes use cosine elevation mu=v*v, placing more
samples near the horizon. Manual bilinear texture loads need no float-filtering
extension or sampler. Zenith nodes must agree. Below-hemisphere sampling returns
a domain-rejection sentinel; general callers MUST use exact atmosphere there.

The probe uses an actual authored doorway floor point as its anchor and the
actual Earth surface frame. A separate bake computes canonical point-origin
atmosphere once per node. Subsequent directional queries sample the field while
retaining the original per-ray box/sphere visibility. Geometry NEVER goes into
the radiance table. This separates expensive medium radiance from local blockers.

No runtime pass, binding slot, scene default or native pipeline is activated by
this checkpoint. The helper is shared WGSL, but other backend execution remains
unqualified. It must not be described as an existing production sky cache.

## Actual Selected Qualification

The extended `tools/earth-house-sky-gpu.mjs` field mode ran under the existing
6GiB/120s/4GiB-free/256MiB-output caps. Owned D3D12 child13068 exited0 in2.34s.
Canonical bake, lookup and dense-reference pipelines compiled with no errors.
Lookup preparation27.09ms, bake699.70ms and reference767.90ms are observed
single-device module/pipeline preparation times, NOT portable guarantees.

All3072 visibility decisions remained unchanged. Dense-reference output is
byte-identical to the preceding actual Earth-house receipt. Selected mean RGB
relative errors versus per-ray integration:

| Receiver | Red | Green | Blue |
| --- | --- | --- | --- |
| Near doorway | .6541% | .5108% | .3542% |
| Deep interior | .1580% | .0931% | .0344% |
| Outside doorway | .5733% | .4575% | .3447% |

The preset receiver-mean budget was2%. This is NOT a universal or directional
error bound: maximum individual visible-ray absolute error was.03819 in relative
engine radiance units. Independent CPU bilinear reconstruction agrees with
actual GPU lookup within1e-5 across these rays. No outside-domain directions
occur in this selected fixture; the general fallback is not exercised here.

The first single-dispatch timing run quantized mostly to zero and was rejected
as performance evidence. The retained run batches128 repeated transport
dispatches per measured interval, alternating reference/cache order over12
rounds, with32 repeated bakes. Raw timestamp bytes and divisors are retained.
Median normalized component span: reference.031744ms, lookup.018432ms, ratio
1.7222x; bake normalized span.018432ms. Timer quantization is65536ns; batching
reduces its relative contribution but does not make these isolated frame times.
Identical repeated inputs and hot caches differ from real application traffic.
No whole-frame FPS, scene speedup, sustained clocks or amortized runtime benefit
is accepted. An independent worker review found no concrete selected-scope
correctness issue and confirmed error/timestamp reconstruction.

Evidence: `docs/evidence/diffuse-sky-field-20261109/`; report SHA256:
6e4a8ab947a88007b68c96c357b3847b7b97e3817e8ce960940080083a0fa016.
Four receipt tests authenticate exact sources/packets and independently
reconstruct interpolation, energy/visibility and timing. Eight numeric helper
tests cover wrapping, poles, node identity, interpolation and rejected domain.
Final full Node suite:5391 passed,38 skipped,0 failed in116.72s. This validates
the added source/evidence tests, not ordinary-browser or native scene behavior.

## Before Runtime Integration

Implement explicit ownership and invalidation for Sun direction/intensity,
body frame/radius/height, atmosphere density/thickness and anchor movement.
Do not reuse a daytime local table over orbital travel or a sunset. Qualify
directional interpolation, night/terminator and movement limits, and provide
exact fallback when the field is unavailable, invalid or outside its domain.
Do not assume the existing primary-camera aerial field satisfies this contract.

Then integrate the graph resource on browser/native with synchronized layout,
absence when indirect/atmosphere are OFF, retirement and startup ordering.
Retain real visibility, improve narrow-aperture sampling separately, and test
the actual coupled house image/full-frame cost. Four-ray variance and old.32
energy policy are not solved by making sky-radiance evaluation cheaper.
No new production release is warranted by this isolated component checkpoint.
