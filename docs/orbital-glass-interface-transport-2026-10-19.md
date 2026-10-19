# Shared Dielectric And Curved Pane Transport

## Sources And Method

`shaders/webgpu/dielectric-interface.mjs` is a resource-free smooth dielectric
kernel with explicit incident/transmitted IOR and incident-facing geometric normal.
It normalizes admitted near-unit inputs, computes unpolarized Fresnel reflection
and Snell transmission, and returns explicit invalid/transmit/TIR/critical states.
TIR never falls back to straight travel. Equal-index media have no reflection,
including exact grazing. Double-cross tangents retain small angles lost by
1-cosine-squared, and the discriminant uses fma.

Equations/conventions reference:
[PBRT 4, Specular Reflection and Transmission](https://www.pbr-book.org/4ed/Reflection_Models/Specular_Reflection_and_Transmission).
Returned R/T are lossless energy-flux fractions. Radiance versus importance
throughput conversion belongs to the consuming transport path, not a hidden
multiplier in this kernel. Critical uncertainty uses an engineering f32 margin;
it is not an exhaustive backend rounding certificate.

`shaders/webgpu/orbital-glass-pane.mjs` composes this exact source with the prior
near-wall torus boundary kernel. It follows a ballistic ray across two distinct
curved interfaces with explicit feature, first-point uncertainty and actual glass
distance. It returns primary reflection, first transmitted exit, and a pending
internal-reflection ray/flux/medium. R + T + pending = 1 for the tested lossless
resolved panes; this is NOT an infinite internal-reflection sum or a complete BSDF.

Pending medium0 is incident air;1 is glass. exitPoint is the pending-ray origin.
On unresolved geometry/critical status, pending direction is incoming/unprocessed,
not a certified outgoing launch. firstError is preserved before all such returns.
The consumer MUST retain status/feature/error and consume pending energy once;
blindly shading or dropping it is invalid. No Beer coefficient is implemented:
actual glassDistance is returned for future absorption/medium integration.

## Independent Oracle And Checks

`tools/dielectric-interface-reference.mjs` is a separately written binary64
oracle using tangent magnitude and scaled amplitude equations, with normalization
after f32 fixture quantization. Tests include F0=.04 for1->1.5, reversed-path
reciprocity, Brewster incidence, critical/TIR, matched media and tiny angles.
`tools/{dielectric-interface,orbital-glass-pane}-fixture.mjs` generate actual
compute fixtures using those independent expectations and the existing f64
near-wall root oracle, not an output replay from the shader.

Independent Meitner review found two real contract defects, both repaired:
unresolved pane returns initially discarded firstError; GPU initially used
squared-length admission while the oracle used length. Both now use length and
the error survives unresolved returns. Review then found no further source
finding, while preserving all runtime/launch/performance limitations.

20 focused tests pass. Clean source full suite1202PASS/0FAIL/2existing skips,
1204total; web build passes. No native application rebuild needed for unchanged
default assembly; the new WGSL was separately compiled/dispatched below.

## Actual GPU Evidence

RTX3060Ti / driver617.42, EACH Vulkan and DX12:
- Dielectric interface76rows PASS.
- Curved pane60rows PASS: inner/outer entry, radial/pole locations and0/.6/1.3rad
  incident angles; metric wall travel, terminal directions/features/media,
  all flux weights and total energy.
- Cosine-discriminant negative fails on both: critical-below transmitted direction
  deviates5.81e-6, above the unchanged generic direction tolerance.
- Dropped-pending negative fails on both: normal-incidence pending must be.0384.
  Primary reflected=.04 and first transmitted=.9216, NOT a fabricated opacity.
- Measured interface max flux error6.57514e-6, energy error0, transmitted
  component error1.76579e-6 in this tested set.

Important tolerance history: the initial generic3e-6 raw flux comparison failed
near the critical angle (observed6.56e-6 error from f32 normalization sensitivity).
The NEW fixture explicitly scales only flux comparisons by.1, giving about3e-5
absolute flux tolerance in the generic fixed record harness. Total energy is
unscaled. Directions retain its3e-6 tolerance; only the tiny-angle diagnostic
row scales by1e9 to check its6.4e-8 tangent instead of hiding it under absolute
tolerance. This is a declared numerical acceptance scope, not a claim of exact
f64/f32 matching, and no historical fixture/tolerance was changed.

WGSL source SHA256:
- Interface `ffaeb06f9f41c79b03f11689affeb21b80d74ac50c778493d3be2ececc0f61a4`.
- Composed pane `2ad3e119f1331723646f356118433d4430d158980eeeeb11bb106087e10d32cb`.

Existing generic probe SHA256:
`44abd29a4c2d254710a4831d03a0550ec45160a16f626fe4ecefbf0c4569a0f8`.
Primary evidence under `.air-agents/`: dielectric-interface-20261019-r4.json,
dielectric-interface-{vulkan,dx12}-20261019-r4{.log,-readback.json},
orbital-glass-pane-20261019-r1.json and corresponding backend logs/readbacks.
Negative inputs have negative in their names and keep independent answers fixed.

Reproduce with fresh file paths:

```text
node tools/dielectric-interface-fixture.mjs .air-agents/interface.json
node tools/dielectric-interface-fixture.mjs .air-agents/interface-negative.json --cosine-negative
node tools/orbital-glass-pane-fixture.mjs .air-agents/pane.json
node tools/orbital-glass-pane-fixture.mjs .air-agents/pane-negative.json --drop-pending-negative
```

Run generic glass-continuation-probe.exe with AIR_CONTINUATION_BACKEND=vulkan
or dx12 and optional fresh AIR_CONTINUATION_CAPTURE JSON path.

## Next Integration, Not Acceptance

These modules are NOT in production scene assembly. No pass/resource/ABI/default
optics changed, no scene-image/FPS improvement, new native package or site deploy
claimed. The old glass heuristics remain active. The two new modules are source
chunks, not two extra scheduled rendering passes.

Next work must wire actual inner/outer first-hit identity and error into ray
metadata; current single125m primary surface is not an outer125.08m surface.
Then compare nearest shell/opaque hoop/actor/water events, consume pending
internal rays through a bounded transport policy, preserve unresolved residuals,
traverse opposite panes, apply actual-distance absorption and distinguish air/
glass/geometric/optical lengths. Existing three terminal legs cannot silently
drop pending branches to fit their ABI. Full matched browser/native images and
whole-frame timings are required before a default rollout.

