# GPU Point Sampler Envelopes

## Implementation And Contract

OFF shared WGSL component `shaders/webgpu/point-grid-bounds.mjs` joins the
GPU-computed coordinate intervals, AHE1 min/max hierarchy and rounded point
bilinear height/weight bounds. It does NOT bound the complete planetary field.
No runtime/ABI/default/deployment changes; mobile355e83811 preserved.

`airPointGridBounds` validates BOTH coordinate intervals before integer texel
conversion. Entirely exterior support returns exact sampler(height=0,weight=0).
Partly crossing support queries only clipped INSIDE bilinear neighbors and then
unions BOTH output intervals with outside0. It never clamps geographic rays or
declares empty final terrain. Sidecar and canonical grid identity remain a host
generation/lifetime contract, not something robust out-of-bounds loads can prove.

Hierarchy budget512 in this capture; incomplete rectangle traversal returns the
GLOBAL range, still conservative. Rectangle-query completion/visit counts are
not retained by this composed probe; no claim of exact-query rate or cost gain.

For each bilinear row, the real convex mix remains in its supplied raw extrema.
`airIvMixRawRange` widens by B*2^-14 + max(1,B)*1024*minNormal, with upper reserve
and final expansion calculated through interval operations. This exceeds the
declared old gamma64*(3B) and FTZ model, including reserve arithmetic. Apply twice
sequentially: row=expand(raw),height=expand(row). If an intermediate leaves
physical[-12000,12000], return UNKNOWN; NEVER clamp/restart from originalraw.
Actual fractions in[0,1] are required; canonical nonnegative in-support F32
coordinate/fract graph provides those interpolation fractions.

Weights bound min(coord,last-coord), rounded division, input clamp and the
smoothstep polynomial. Exact0/1 cases require the WHOLE rounded quotient interval
to pass its clamp threshold. Polynomial outputs are NOT clamped afterward and
may conservatively extend outside[0,1]; future composition must honor those
intervals or reject them. Sampler bounds alone never justify a ray miss.
Independent bounded Codex review accepted the reserve and highlighted the
intermediate-domain constraint; implementation preserves fail-closed behavior.

## Actual Execution

Dawn D3D12 / RTX3060Ti owner29272 terminal0/8351.332ms wall; module/pipeline API
preparation6183.386ms is NOT frame time, cold application startup or a universal
compile-time guarantee.5owned buffers released; no compiler/validation/device
errors. Actual3,520,448B sidecar for actor+camera grids; binding/upload identity
reconstructed and hashed on host, not whole-buffer GPU readback.

3280retained actual frame/ray segments and controls, five ordinary scalar
coordinate+height+weight samples per segment:
- 3279GPU-bounded segments, one behind-body UNKNOWN;16395samples enclosed.
- All16400ordinary four-component scalar records byte-exact to independent
  earlier RTX point-grid capture, including the unsupported-domain samples.
- Five active transition witnesses strictly between0and1; five support-crossing
  witnesses admitted;6006actual outside-support samples remain height=weight=0.

Archive `docs/evidence/point-grid-gpu-20261112`,713084B,
SHA256749e985075e2ad32b00056af8d958e1a5032800358301d1be7c03f111bcf6337.
`tools/point-grid-gpu-evidence.mjs` independently rebuilds shader/input/sidecar
from immutable canonical field/context archives and verifies actual scalar
identity and bounds. Negative tests discard transition weights/outsidezero,
corrupt samples/input/field/source and remove cleanup; all reject.
12focused tests pass, including retained GPU coordinate and hierarchy evidence.

## Open Gates

This is sampled numerical evidence for a declared arithmetic graph, NOT a proof
of every interior value/compiler/device or full field. This hardware cohort uses
actual point grids; no new negative-height synthetic point-grid cohort was run.
Signed reserve reasoning and earlier canonical sampler negative controls do not
replace that missing GPU-bound cohort. Other backends and sustained cost remain
unqualified. Height+weight envelopes still need actor moat, parent ERP/fine
composition and rational radial-altitude bounds before whole positive-cover
traversal. Then require completed-query controls, full-RHI image/cost and ordinary
Rocket FPS. Production unchanged; original goal remains ACTIVE/incomplete.

```text
node --test tests/point-grid-gpu-source.test.mjs tests/point-grid-gpu-evidence.test.mjs
node tools/point-grid-gpu.mjs <dawn-index.js> <new-output-directory>
```
