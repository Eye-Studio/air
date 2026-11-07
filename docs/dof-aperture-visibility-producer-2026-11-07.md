# Shared Aperture Visibility Producer

## Implementation

`shaders/webgpu/ray-primary-entry.js` now exposes
`createRayApertureVisibilityEntryWGSL`. Manifest pass `apertureVisibility`
reuses the canonical primary geometry, `traceScene`, `proCameraPos`,
`proCameraRay` and `storePrimaryHit`; it does not compile shading, atmosphere
lighting, reflection transport, optics or postprocessing into this entry.
It is NOT added to the ordinary core/optional/auxiliary startup orders.
The existing primary source retains exact hash `cfd6712d...`.

The pass traces ONE aperture sample per selected pixel. The sample is a16B
immutable uniform at group2/binding0: lensXY in the unit disc, enabled1/0,
reserved0. `engine/render/aperture-visibility-frame.mjs` validates/quantizes the
packet, pulling a rounded boundary point inside the disc if necessary.
Both origin and direction use the SAME sample and canonical spherical focus.
Central lensXY0 takes the ordinary pinhole path, avoiding a second normalization.

Group2/binding1 is sampled R32Uint demand, bit0, with exactly
ceil(viewWidth/8) by ceil(viewHeight/8) texels. Coordinates are VIEW-LOCAL;
eye offset applies only to output G-buffer addressing. Off, invalid packet,
invalid mask size, unselected tiles, nonzero gid.z and out-of-view pixels return
before scene intersection. All four output target dimensions must agree.
Unselected pixels are untouched; they are not valid layer results.

The outputs MUST be separately owned from ordinary primary targets:
Hit0 RGBA32Float metric distance/normal, Hit1-3 RGBA16Float material/flags/UV.
Distance is from the sampled optical origin. No radiance, coverage, history or
completion flag is disguised in these channels. A caller must provide immutable
current per-view demand/packet ownership and consume ONLY selected results.
No automatic demand classifier or ordinary RHI owner exists yet.

`native/tools/export-aperture-visibility.mjs` explicitly exports the same shared
factory for Full, Lab, WorldDry, WorldDryRelief and WorldWater, with ABI metadata.
Its optional bounded Naga validator authenticates sources before validation.
These are optional tooling exports, not a native frame-graph/runtime activation;
normal native assembler, pinned auxiliary catalogs and default startup stay as-is.

## Executed Evidence

`docs/evidence/aperture-visibility-20261107/` contains77 indexed files and5
current source snapshots, actual GPU raw outputs/inputs and five Naga exports.
`tools/pack-aperture-visibility-evidence.mjs` validates input pins and creates a
NEW archive; no raw readback is manually authored or rewritten.

`tools/aperture-visibility-gpu.mjs` executes actual current Lab-capability trace
and optical pipelines on D3D12. Two real scene spheres are checked against an
independent double-precision geometric reference at every selected pixel. View
13x9 has eye offset3 in a20x12 target, including odd partial8x8 tiles.

Nine controls: canonical/central, disabled, zero mask, wrong mask size, opposite
lens points, selected partial tiles and omitted dispatch. Central output matches
all four canonical planes byte-for-byte. Ordinary full-view writes117 pixels;
selected partial mask writes69; disabled/invalid-size/zero/omitted write0 and
retain exact NaN poison everywhere. Opposite lens outputs retain correct metric
depth, normal, material and sphere ID. Right aperture reveals the rear sphere at
FOUR pixels where the canonical primary hit the foreground sphere (left reveals0).
This is actual new geometric visibility, not just displaced shaded-image taps.
All readback geometry/poison checks are independently repeated by receipt tests.

The first run exposed non-bit-exact central rays caused by focus-point
renormalization. That assertion was NOT relaxed; the central fast path fixed it.
Final owned job PID26720 exited0 in1.152s TOTAL wall time, with existing6GiB/
120s/4GiB-free/256MiB-artifact guards. Pipeline creation measured269.0ms trace,
263.4ms optical on this local cached D3D12 setup only: not universal compile
latency, frame cost or FPS. GPU validation/device/cleanup errors are empty.
Five profiles additionally pass actual native Naga parse/validation; that is
NOT five-profile GPU execution, DX12/Vulkan/Metal parity or image acceptance.

## Remaining Integration

Do NOT feed this sampled G-buffer into ordinary lighting without updating its
ray origin/direction: existing transport entries still reconstruct PINHOLE rays.
Next implement the matching shared sampled-ray shading contract and bounded
automatic demand owner, then integrate aperture radiance with explicit sample
coverage/history. Keep raw exposure-meter input and ordinary visibility intact.
Late-raster character/rigid geometry needs matching optical visibility too;
this sphere fixture does not prove that feature. Tile selection is currently
supplied by QA, not an engine-generated conservative visibility mask.

Do not claim one sampled layer alone solves arbitrary multi-occluder visibility.
Test both hidden-patch worlds, controlled ordering, ordinary motion/occlusion,
total frame budget and native/mobile/XR before default/public activation.
The full Earth/performance/water/platform/game goal remains active.

Focused source/receipt checks:8 pass. Native validator build passes15.47s;
five explicit Naga validations pass. Final web build passes209.1s AFTER the
central-ray correction; earlier157.3s build preceded that correction and is not
used as current-source evidence. Full Node4604pass/38skip/0fail (105.37s);
one formerly optional Naga test now runs because the validator is present.
Standard native `cargo check --offline --manifest-path native/Cargo.toml
--bin gl-native` passes17.45s. Cargo generation and generated-tree snapshot
tests ran serially. Assembly check passes; no assembly-only claim substitutes
for the actual GPU checks above. Independent final source/receipt/scope review
found no blockers. No production deployment or window restart.
