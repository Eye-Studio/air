# Static Sun Shadow Projection Staging

User requirement remains real geometry shadows on receivers and on incoming
sunlight inside fog. The following preparation is NOT an implemented shadow.

`engine/render/static-sun-shadow-frame.mjs` fits a local-metre AABB to a64B
orthographic WebGPU-depth matrix. Input Sun points toward the emitter, projected
through the forest's right-handed world basis; no world anchor enters F32.
Sunward blockers have smaller depth. Host disables map use at/below horizon.
Fit bounds must cover BOTH casters and receivers, including the ground domain.

`shaders/webgpu/static-sun-shadow.mjs` exports a depth-only vertex module using
actual32B rigid vertices/indices, and parameter-only2x2 bilinear depth-PCF lookup.
Clear depth1, compare less, two-sided caster policy needed for grass. Lookup
bias is expressed in metres; out-of-coverage returns visible. This filter is
not a physical finite-angular-Sun penumbra model. Basis reference switching,
texel stability, finite shadow distance and receiver coverage need validation.

Six focused CPU/source tests pass. Actual NVIDIA/Dawn D3D12 depth-render and
lookup-compute PIPELINE CREATION passed (.static-sun-shadow-compile-20261109.log).
No actual depth draw, lookup dispatch, shadow image or performance measurement.
No renderer resource owner, binding, surface receiver or fog integration yet.
These modules have no production imports/default effects.

Next integrate one bounded shared depth-map owner and actual geometry draw;
validate lit/blocked/occluder-motion controls and disposal. Apply visibility to
DIRECT sunlight only, including per-sample fog sunlight. Never multiply the
whole HDR result, ambient, sky or indirect light to fake a direct shadow. Preserve
browser/native shared WGSL and actual scene/performance acceptance gates.
