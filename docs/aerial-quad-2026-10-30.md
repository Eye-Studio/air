# Adaptive Surface Aerial Perspective

Prototype/default OFF. This is spatial quadrature reuse, not the previously
rejected per-sample cooperative atmosphere or Direct sky wavefront. Direct sky,
secondary ray paths, visibility geometry and all canonical quadrature equations
are unchanged. It does NOT implement the complete Hillaire LUT architecture.
The production sky/aerial-perspective separation is contextual reference:
https://doi.org/10.1111/cgf.14050 (Hillaire,2020).

## Method And Limits

`shaders/webgpu/ray-aerial-quad.js` transforms the ordinary atmospheric stage
before closure pruning. An8x8 workgroup shares one integrated camera segment
within eligible2x2 quads. Eligibility requires four positive non-ring hits,
enabled atmosphere, camera outside water, normals dot>=.9999 and distances
within min(2m,1% of leader distance). Mixed and incomplete quads use canonical
per-lane integration. Two unconditional workgroup barriers follow initialized
metadata and leader production. No new GPU bindings/FrameUniforms/textures.
The final source has ONE static integrator call site: shared leaders and exact
fallback lanes use a combined execution mask before the second barrier. Their
local result is retained for fallback instead of duplicating the heavy call in
two branches. Initial two-call artifact5a840cfb is superseded for runtime QA.

Homogeneous-transfer length correction rescales the leader layer per pixel.
Ratio1 is exact identity; alpha<=1e-6 uses the linear limit without cancellation
or divide-by-zero; saturated alpha stays saturated. Clouds and per-pixel glow
remain in the cloned canonical effect wrapper. Sharing is an APPROXIMATION:
depth/normal agreement does not bound radiance or volume-shadow disagreement.
Do not call geometric edge fallback a proof of global visual equivalence.

The initially requested .1%/25cm gate shared zero pixels in a plane proxy.
With the actual proCameraRay scaling,789x610/fov70, camera[13,7,15] looking at
[2,1,-4], the relaxed gate shares347312/428970positive proxy pixels (80.96%).
This is analytic plane evidence, not actual scene coverage or FPS.

## Host And Acceptance

Loopback precision QA +framePerf=1+aerialQuad=1 exposes an explicit compile
button and disabled-until-ready checkbox. Baseline stays selected during
compilation. Pro reuses its existing serial compiler/cache and atmospheric
layouts; the same live scene can switch without recompiling all materials.
Cloud graphs select canonical atmosphere. Nothing auto-enables this in public.
QA panel/listeners retire on scene abort and late compilation cannot update it.

Codex Banach implemented only builder/tests; coordinator owns host and GPU gate.
Actual Naga exposed the initial reserved WGSL name active, corrected to
pixelActive. Canonical variants include line lighting false/default/true.
Focused9PASS including24Naga modules. Full development2546PASS/1skip/2547total,
56.96s before later HTML-only witness additions. These are not scene acceptance.

Actual Chrome GPU production modules with disabled terrain/water packets and
synthetic primary geometry:992020components, five daylight/sunset/night/edge/
airOFF cases, stereo offset3 and odd257x193viewport. Canonical output changes
up to.7155HDR at sunset; it is not a copy-only fixture. Shared-layer poisoning
changes22716pixels, proving the candidate branch executes. Edge/airOFF outputs
are exact; current smooth fields quantize identically to canonical rgba16f.
This does NOT cover volume-shadow discontinuities or real terrain.

The cheap geometry pass timing is worse: baseline~.393ms/adaptive~.524ms on
smooth plane; checker fallback~.459/.524ms (24samples, GPU timestamps). Clock
state is uncontrolled and precision quantized65536ns. This is NOT game FPS or
a reason to enable the approximation. One real full-relief same-scene A/B is
the next gate; if total cost or image regresses, reject without promotion.
