# Rounded Bark And Night Light

## Tree Authoring

`engine/game/forest-scene.mjs` replaces flat-shaded hexagonal trunks with eight
inward-irregular sides and smooth radial normals. Shared indexed rings duplicate
only their UV seam; end caps retain separate flat normals. Seeded placement,
three curved sections,3m first bend, spawn and physics descriptors are unchanged.
Independent tests compare them against the authenticated prior factory. All
156672tested reconstructed ring corners remain inside the original colliders.

1088trees plus2500unchanged grass tufts use79632triangles/88752vertices and
3795664packed export bytes (3.62MiB), versus6.41MiB of duplicated geometry.
The80k-triangle/7MiB authoring limits and16MiB native mesh cap remain explicit.
This is not distance LOD or crowd/whole-frame performance acceptance.

`tools/bake-forest-bark.mjs` deterministically authors opaque1024x512
`assets/forest/bark.png` (51647bytes). Original grass swatches remain intact;
trunks unwrap into a guttered bark panel with a4m vertical repeat. Explicit
`repeatTexture:true` in `env/browser/forest-world.mjs` enables repeat addressing
in the ordinary RHI atlas sampler; default other materials still clamp. Mips
and8x anisotropy remain the normal browser upload path. Color texture and small
geometry irregularity are implemented; there is no bark normal/displacement map.
Decoded atlas plus mips adds about2.67MiB, offsetting most geometry savings:
do NOT claim total VRAM halved.

Native authoring exports only an allowlisted PNG identifier/dimensions, never
decoded2MiB RGBA as JSON numbers. Rust decodes the SAME embedded asset through
`image`; authoring JSON stays1495070bytes, below2MiB. Legacy8x1palette packets
and historical authoring factories remain supported with exact original bytes.
Actual native forest6units and JS export/history9focused tests pass.

## Evidence

`tools/forest-scene-gpu.mjs` now uploads the actual PNG atlas and repeating
sampler. Actual512x320 D3D12 close-trunk and wide views pass with160CPU fog
witnesses EACH, maxF16 error about.000061 and zero GPU errors/resources after
dispose. Images inspected before/after fog. Complete raw source/input/output
receipts compressed in `docs/evidence/rounded-bark-20261109/gpu.zip`; strict
archive SHA and all embedded artifact pins are tested. These isolated images
use synthetic sky/ground and no new tree-shadow/final-browser/FPS acceptance.

## Night Illumination

`engine/render/atmosphere-sky-boundary.mjs` supplies a shared clear-air boundary
estimate, matching local fog's approximate isotropic sky source: solar energy,
Rayleigh/Mie column, air density, altitude and smooth twilight. It returns ZERO
without Sun/air or in deep night/vacuum; there is no authored minimum. Browser
character ambient uses its luminance instead of fixed earth/orbit floors.
Anchor subtraction precedes small offsets in the altitude calculation.
`shaders/webgpu/character.js` also removes unconditional albedo*.015 emission.
Three new boundary/source tests plus visor/reflection tests pass. This is NOT
occluded hemispherical irradiance, local-fog incident scattering, Earthshine or
native world-host illumination parity. Character per-fragment tree shadows and
Sun-to-surface fog attenuation are still required, not implemented here.

The existing CPU `sampleCharacterSunShadow` multiplies the WHOLE actor using
one anchor ray. This explains the user's abrupt fully-lit/fully-dark motion.
Next atomic receiver integration must build the forest map BEFORE actor draw,
pass the real view to the character owner, apply depth visibility PER FRAGMENT,
and remove the anchor multiplier ONLY when that route is ready. Reuse the same
analytic fog field for source-to-surface extinction; camera-leg fog after raster
does not solve incident light. Never fake this with brighter ambient, material
color changes, cylinder shadows or a single character-wide transmission factor.

Full root suite AFTER legacy compatibility/reversal fixes:6052tests/6014pass/
38skip/0fail. Earlier three failures (one parent/subtest pair plus historical
export) were repaired without changing archived hashes; focused9pass confirms
original image/export bytes and188legacy shader hashes. New archive/host tests
also pass separately. Root full native/browser image/performance gates remain.

## Selected Browser Release Gate

The isolated release checkout excludes unrelated research and native changes.
Its full bounded Node suite passes3349tests/3309pass/40skip/0fail, recorded in
`.air-agents/rounded-bark-release-node-20261109.log` in the coordinator workspace.
The shared browser tree/atlas and night-lighting edits are selected, but native
upload/decode implementation remains on the research branch. Existing isolated
GPU receipts do not establish ordinary browser image or whole-scene FPS.
