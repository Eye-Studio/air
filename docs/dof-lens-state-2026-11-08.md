# Authoritative Optical Lens State

## Result

An optional optical primary now quantizes its lens coordinate to F16 BEFORE
tracing, then publishes that same coordinate in existing `gbufHit3.zw` alongside
unchanged UV in `.xy`. Direct's five stages and the optional raw Indirect
consumer reconstruct from the stored coordinate, not another sampling call.
This adds no texture allocation or G-buffer format/binding change.

Actual controlled D3D12 Direct and enabled Indirect match independent CPU
camera origins/directions reconstructed from that state. Wrong-camera controls
fail while preserving the same primary lens data. This is transport alignment,
not a finished low-noise bokeh effect, full graph integration, game FPS or a
release. The full project goal remains unchanged.

## Source And Contract

- `engine/render/aperture-lens-state-plan.mjs` owns the shared frozen ABI and
  pure view/sequence admission. Enabled plans require explicit exclusive
  `ray-aperture` primary ownership and `lateRaster:false`. Off returns null;
  malformed views, generations and packets fail closed. Generation labels
  do not prove a GPU publication is fresh. Packet allocations remain caller
  owned and must stay immutable until their submission is consumed.
- `shaders/webgpu/aperture-lens-state.mjs` supplies scoped factories, not global
  mutation or ordinary startup registration. `quantizeToF16` makes the traced
  point exactly representable in the target; an inward boundary correction
  prevents quantization from leaving the disc. Direct reads `.zw` after bounds
  checks, validates finite disc coordinates, and uses them for origin AND
  direction. Nominal `uCamPos()` is not globally overridden.
- The primary's existing `labSurfaceDifferentials` now uses the physical
  optical origin before tracing materials. Its remaining differential math is
  unchanged and guarded against canonical-source drift. This is a camera
  footprint leg, not a planetary precision anchor. Textured-LOD GPU acceptance
  is still open; the controlled floor uses a plain material.
- `shaders/webgpu/aperture-lens-effects.mjs` adds demand-only raw Indirect and
  Specular specializations. It checks mask bit0, initializes stored lens after
  bounds, and redirects only audited camera legs. Unknown origin consumers
  reject. Planet altitude/rebasing anchors remain nominal. The overview
  Specular relief reconstruction keeps its exact nominal-altitude expression;
  additional origin uses in that function reject rather than inherit an
  unlimited exemption.

`gbufHit3.zw` cannot detect stale generations, changed scene data or a late
pinhole overwrite of Hit0/Hit1/Hit2. Actual producer-to-consumer ordering,
identical camera/coverage uniforms and immutable scene/mask publication are
host responsibilities. A valid lens value is NOT readiness/provenance proof.
The ordinary game still has incompatible late character/rigid raster paths.
They are not silently admitted, and excluding the astronaut is not acceptable
as the final game solution.

## Actual GPU Evidence

`tools/aperture-lens-state-gpu.mjs` reuses the controlled96x64 sphere/floor
scene. It explicitly enables path transport and authors one real emissive
sphere, because headlamp-only transport cannot exercise the existing
Sun/sky/emission one-bounce estimator. The initial headlamp-only diagnostic
correctly failed its contribution/control gate; it was not waived.

`tools/helpers/aperture-indirect-fixture.mjs` executes actual shared Indirect,
an unadapted CPU-ray reference, and a wrong-lens control. The reference's
origin override is Lab-only, never a template for world precision code.

| Check | Mean Absolute RGB | Maximum |
| --- | ---: | ---: |
| Direct vs independent CPU camera | 0.0000001577 | 0.0009765625 |
| Indirect vs independent CPU camera | 0.0000001577 | 0.0009765625 |
| Wrong Direct lens vs reference | 0.11746512 | 3.18933105 |
| Wrong Indirect lens vs reference | 0.00089466 | 0.95996094 |
| Indirect contribution over Direct | 0.00195539 | 0.95996094 |

The parity gate remains maximum .004. Maximum observed normalized lens change
from F32 authored point to stored F16 was .000488043. This is one sample of
a four-point sequence, not a new convergence/noise-quality trial. Existing
sampling variance and the full-image quality failures remain unresolved.

Final owned GPU run completed in5.165s inside the existing6GiB/120s job guard,
4GiB available-memory floor and256MiB artifact cap. That wall duration is not
a GPU frame time or FPS. No performance gate is accepted.

## Native And Receipts

`native/tools/export-aperture-lens-state.mjs` exports24 shared WGSL modules:
visibility, Direct5, raw Indirect and raw Specular for Lab/dry world/overview
relief. All24 passed actual local Naga validation. This is not native pipeline
execution or Metal/Vulkan image parity; raw Specular is not a replacement for
the required small staged runtime graph.

`docs/evidence/aperture-lens-state-20261108/index.json` retains49 GPU artifacts,
25 native artifacts (24modules+manifest), and16 source snapshots. Numeric and
compressed bytes are pinned; current-source comparison permits only CRLF/LF
checkout conversion. Wrong-lens primary state must match byte-for-byte.

`node --test tests/aperture-lens-state-plan.test.mjs tests/aperture-lens-state.test.mjs tests/aperture-lens-effects.test.mjs tests/aperture-lens-state-evidence.test.mjs`

Eighteen focused tests pass, including independent reconstruction from every
stored lens point, retained HDR comparisons, enabled indirect contribution,
strict failed controls, ordinary-source nonmutation and nominal-anchor guards.
Full Node suite: 4677 passed,38 skipped,zero failures (97.36s). All owned GPU,
exporter and test handles reached terminal state. No ordinary browser/native
launch or visual acceptance is inferred from these checks.
Shared pass assembly validation and offline native `cargo check` also passed
(11.19s, existing warnings). Browser packaging was not repeated: no ordinary
runtime entrypoint or startup shader catalog is changed by this milestone.

## Next Gates

Carry this one ray contract through staged Specular, Glass, Glossy, atmosphere,
finish and motion/history, with actual GPU checks rather than parse-only
claims. Integrate real character visibility without mixing a pinhole late
layer into the optical primary. Then qualify bounded spatial/temporal
reconstruction, moving-camera/disocclusion behavior and screen-resolution
cost. Sun/atmosphere, water and world-scale image checks remain required.
This work does not fix doorway sky irradiance or any other outstanding scene
requirement merely by sharing the optical origin.
