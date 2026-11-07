# Sampled-Ray Direct Transport

## Shared Implementation

`EngineDirectTransportBuilder.createApertureDirectTransport` in
`shaders/webgpu/ray-direct-transport-builder.js` adapts the existing finalized
FIVE-stage compact dry Direct graph. It retains Prepare / Local / SolarVisibility
/ SolarColor / Compose, the16B scratch record and tiled continuation ABI. No
lighting formula is cloned into a new monolithic shader. Original graph objects
and ordinary generated shader bytes are unchanged by the optional adaptor.

Group2 already owns continuation storage and tile parameters. Optical lighting
therefore binds the SAME16B sample packet and sampled R32Uint8x8 demand mask at
group3/bindings0/1 (visibility producer uses group2 for them). Every entry checks
the identical immutable per-view sample/demand BEFORE hit/scratch loads. Mask
coordinates remain view-local, including arbitrary transport-tile origins and
eye-offset G-buffer addressing. Disabled/unselected pixels do not write HDR or
scratch. Inputs/outputs must be separate from ordinary primary/HDR resources.

The entry reconstructs both origin and direction from the same optical sample.
The central sample retains the canonical pinhole fast path. Camera-leg functions
for sky, atmosphere and camera-Sun visibility use the sampled origin; authored
Sun/headlamp/line-light anchors are NOT moved.

Crucially, this is NOT a global `uCamPos()` override. Large-world precision
helpers reconstruct positions relative to nominal camera height/body metadata.
`heightAboveGravityBody`, `intersectGravityBodyShellRange`, orbital-local point
and overview-relief radial/direction anchors retain their exact original bodies.
The canonical camera helper also retains the nominal spherical-focus center.
Only an audited whitelist of camera-leg consumers is specialized. Unknown
camera consumers, ABI collisions, wet/noncompact graphs and deferred primary
sky fail closed; deferred sky needs its own matching optical atmosphere owner.

`native/tools/export-aperture-direct.mjs` explicitly exports the same five
sources for Lab / WorldDry / WorldDryRelief. It does not modify ordinary native
catalogs, cold startup or native runtime ownership. All15 sources pass actual
bounded native Naga validation. These checks are NOT profile GPU execution.

## Actual GPU Evidence

`tools/aperture-direct-gpu.mjs` performs fresh actual scene visibility, then the
five actual Direct stages on D3D12. The fixture uses the existing two spheres,
13x9 view at eye offset3 inside20x12 targets, including partial8x8 mask tiles.
The headlamp remains physically fixed while the camera aperture point changes.
There are12 cases: two materials (nonemissive headlamp / emissive rear sphere)
times central / left / right / disabled / zero-mask / selected-partial controls.

The independent camera reference uses the UNADAPTED five-stage graph, with only
entry direction loads replaced by independently computed F32 CPU lens rays and
a separate immutable uniform snapshot whose camera origin is the lens point.
Lighting bodies and authored light uniforms stay canonical. Lab only: shifting
the nominal reference uniform is not a valid oracle for large-world anchors.
Fresh immutable buffers avoid queue.writeBuffer aliasing between variants.

Actual sampled HDR equals this CPU-camera reference exactly at F16 RGB in all
six active whole-view comparisons (declared acceptance tolerance was absolute
.002 + relative.002 for CPU/GPU rounding). Central HDR is byte-exact ordinary
Direct, including outside-view poison. An intentionally WRONG unadapted
pinhole-camera shade of the sampled hits fails that SAME tolerance in41 pixels;
the reference is not an emission-only/vacuous camera test.

Right-lens samples shade FOUR rear-sphere pixels hidden by the canonical front
sphere in EACH material case (eight HDR witnesses total). All selected outputs
are finite, alpha1 is retained. Whole-view writes117 pixels, selected partial
mask69, disabled/zero0. Inactive HDR and poisoned scratch remain exact. This
proves the current visibility->Direct component, not complete optical rendering.

`docs/evidence/aperture-direct-20261107/` stores196 indexed files and6 current
source snapshots, all shader inputs, uniforms, CPU rays, masks, raw G-buffers,
HDR, scratch and native Naga exports. The existing evidence packer now has an
explicit `direct` mode; old visibility mode stays intact. Receipt tests verify
all bytes/hashes, source generation, CPU ray/frame values and all numeric gates.
No readback is manually rewritten. The owned GPU PID26096 exited0 in4.394s
TOTAL diagnostic wall time under the existing6GiB/120s/4GiB-free/256MiB-artifact
guards. GPU validation/device/cleanup errors are empty. Pipeline creation
observations are component metadata, not game frame times or portable cold
compile guarantees.

## Limits And Next Work

The fixture has Sun intensity0, atmosphere disabled and no line lights. The
Solar stages execute their disabled branch. This is NOT GPU verification of
optical Sun/atmosphere/relief/line-light shading; world anchors are source/Naga
qualified only. The dry adaptor rejects water topology. Reflections, indirect,
late-raster optical character/rigid visibility and other effects still need
matching sampled-ray handling before they may be added to optical radiance.

No ordinary RHI owner, automatic conservative occlusion-demand producer,
multi-sample HDR integration/history, full-game image/frame-budget acceptance,
native optical runtime or mobile/XR acceptance exists yet. Those remain next;
do not wire sampled hits to ordinary pinhole transport or call this a complete
bokeh fix. Preserve raw exposure-meter HDR, ordinary scene targets and original
history alpha when integrating. The full project goal remains active.
Demand must cover the ACTUAL optical-ray footprint: the legacy postfilter's
32-pixel CoC cap is not a proven bound for canonical lens rays at arbitrary
aperture/depth. Do not silently reuse that cap as a visibility guarantee.

Focused source/raw receipt checks:9 pass. Default assembly check passes.
Native `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native`
passes11.10s; web build passes151.0s. Full Node4613pass/38skip/0fail in94.67s.
Cargo generation completed BEFORE generated-tree snapshot tests. Independent
final source/raw-receipt review found no blocker or vacuous camera acceptance.
All owned GPU/build/test processes are terminal. No production deployment or
window restart; ordinary visual bokeh is not declared fixed.
