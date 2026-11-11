# GPU Parent ERP And Height Envelopes

## Implementation

OFF shared sources: `parent-coordinate-bounds.mjs` follows canonical camera-local
normalization, latitude/longitude, rounded degrees, wrap and ERP coordinates.
Admits nonpolar abs(Y)<=.99, positive-normal Z and fixed-normal-sign X/Y.
Unsupported signs, normalization, wrap or overflow return invalid intervals,
never empty terrain. Longitude wrap must certify rounded quotient floor0.
All four returned intervals MUST validate before texel conversion.

Asin uses an inherited atan/root enclosure I containing both exact asin and
admitted inherited numeric values. Its full width bounds their possible
separation; I expanded by width(I)+6.81e-5 covers the WORSE absolute/inherited
error contract. Interval arithmetic pads reserve evaluation. Mathematical angle
limits are not used to clip error bounds. Independent Codex review found no
concrete false-bound gap within the declared normalization/arithmetic contracts.

`parent-grid-bounds.mjs` admits periodic ERP2..4320x2160 and optional single
602square fine tile. Polar rawY branches remain UNKNOWN. Both bilinear stages
use sequential signed mix reserves. Fine wrapped-longitude floor must be unique;
whole-exterior returns coarse and uncertain support crossings return UNKNOWN.
Weights are not clipped after their polynomial. Eight interval-evaluated corners
bound the real parent/fine blend, with an additional uniform operand-magnitude
rounding/FTZ reserve for interior source evaluation. This does NOT assume extrema
of a rounded expression occur only at corners. Physical intermediate overflow
rejects rather than clamping. AHE1 packet identity/lifetime remains a host duty.

These are NOT final actor/camera composition or whole-field visibility bounds.
No runtime/binding/default/deployment changes; mobile355e83811 preserved.

## Actual Evidence

Dawn D3D12 / RTX3060Ti owner18692 terminal0,8249.326ms wall; module/pipeline API
preparation5995.941ms NOT frame time, cold startup or a cross-device guarantee.
All10owned buffers released; no shader/validation/device errors. Two authenticated
496B UBO cohorts, canonical12,886,552B field and17,972,240B parent/fine hierarchy.
Sidecar upload hash reconstructs host bytes, not whole-buffer GPU readback.

2462retained real-ray/control segments, five scalar samples each:
- 1883GPU-bounded coordinate AND parent-height segments;9415samples enclosed.
- 579UNKNOWN segments retained, including the two pole/negative-Z controls.
  They are not accepted misses. Full-world quadrants/poles are not implemented
  in this optional bound path; canonical rendering stays unchanged.
- All12310ordinary coordinate records byte-exact to independent earlier RTX
  parent-coordinate capture. Scalar parent heights execute original canonical
  sampling code; there is no independent historical height recording for the
  complete real+toy cohort, so no historical height bit-identity claim.
- Three northeast/northwest/southeast controls remain bounded. Fine support
  crossing policy and weighted interior blending additionally have CPU/source
  tests; no claim that this GPU cohort exhausts every fine transition branch.
- Hierarchy budget512. This probe does not retain per-query visits/fallback
  flags, so no exact-reduction rate, logarithmic cost or speed gain is claimed.

Archive `docs/evidence/parent-grid-gpu-20261112`,584959B,
SHA2563375f25d439f2aaf350476fbeedd71e7f4295c55d233106b1e2fcd1f088ec46d.
`tools/parent-grid-gpu-evidence.mjs` reconstructs exact inputs, sidecar and whole
selected shader, verifies cohorts and actual sample enclosure. Negative tests
reject narrowed coordinate/height intervals, altered scalar/field/UBO/input/source
and missing cleanup.15focused tests pass, including radial and point-grid GPU
evidence. Shader selection remaps the QA hierarchy to group1:0 explicitly;
this is not a production slot assignment or a silent uniform-binding alias.

## Next Gate

Join parent, actor, camera, moat and rational altitude into one shared field
enclosure, with opaque actor elision admitted only for its explicit changed
shader graph. GPU-qualify mask and signed-weight composition together, including
active actor/camera controls. Then run positive-cover traversal on original273
clipped rays with conservative UNKNOWN fallback and completed-query negative
controls, followed by full-RHI image/cost and ordinary Rocket FPS.
Current evidence is sampled arithmetic, NOT continuous/compiler/universal-device
proof or app acceptance. Production unchanged; full original goal ACTIVE.

```text
node --test tests/parent-grid-bounds-source.test.mjs tests/parent-grid-gpu-evidence.test.mjs
node tools/parent-grid-gpu.mjs <dawn-index.js> <new-output-directory>
```
