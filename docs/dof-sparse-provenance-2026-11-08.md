# Sparse Physical Optical Samples

## Shared Implementation

`shaders/webgpu/optical-temporal-sparse.mjs` derives opt-in owned/borrowed kernels
from the unchanged canonical accumulator. Binding14 is an 8x8-tile R32Uint
physical-demand texture; bit0 means a fresh physical sample was produced.
Absent samples are never fetched. Compatible physical history may reproject,
but its sample count does not increase. Rejected/missing history yields zero
physical count. Present finite samples retain the canonical averaging arithmetic.

The separate sparse display binds reconstructed fallback and demand. It displays
accepted physical means where available, otherwise fallback RGB. Distance alpha
comes from a present finite sample, otherwise fallback alpha. Fallback RGB NEVER
enters physical means/counts. Nonrepresentable display inputs fail closed rather
than clamp HDR energy. Default dense shaders, bindings and arithmetic remain
unchanged. Sparse behavior requires explicit `sampling:'sparse'` in
`rhi/webgpu-optical-temporal-owner.mjs`; invalid aliases/extents reject before
recording. No extra owner-owned full-view texture is allocated.

`rhi/webgpu-optical-camera-graph.mjs` opts in through `sparseSamples:true`.
`engine/render/optical-physical-demand.mjs` snapshots caller words and selects
every continuation tile intersecting any demanded 8x8 tile, including odd tile
boundaries. Entire empty transport tiles are omitted, not merely early-returned
inside a full dispatch. An empty view records no sampled visibility or shading.
All-view central guides remain mandatory and use a DIFFERENT all-ones demand
texture, never the physical selection. This preserves rejection metadata at
unsampled pixels. CPU demand/fallback validation precedes GPU mutation.

`engine/render/optical-live-plan.mjs` admits the extra R32Uint mask before any
allocation: 4*ceil(width/8)*ceil(height/8) bytes, 384B at96x64 and32640B at960x544.
The 180B/pixel view/history payload is unchanged. Borrowed fallback radiance is
excluded from ownership just like scene inputs and must be accounted by its
producer. Queue writes require actual submission before the next graph encode;
no assumption that afterSubmit alone submits an encoder. Resize/Off/fences and
source-generation identity contracts remain in force.

## Actual Verification

Three serialized owned D3D12 jobs used the existing6GiB/120s/4GiB-free/256MiB
guard. Each ran74 frames of full94800-triangle character, real pose/sphere/
camera/focus changes. `optical-sparse-dense-20261108` requalifies the default:
105readbacks+74fresh sample hashes exactly match the original graph.
`optical-sparse-all-20261108` selects all physical tiles: the same105outputs and
74hashes are exact despite the new sparse shader and bindings.
`optical-sparse-empty-20261108` selects none: all60central guide/normal/motion/
reactive readbacks stay exact, every captured physical mean/count is zero, and
the separate known fallback is displayed with its own alpha. This is not
optical shading quality or a measured speed claim.

`tools/optical-sparse-gpu.mjs` executes16 additional owned/borrowed controls:
cold absence, first physical samples on opposite sides, holding with poisoned
absent samples, physical averaging, reactive clear, restart and invalid PRESENT
samples. Independent receipt reconstruction reads raw input/output floats and
does not trust reported means. Three unique sparse WGSL modules additionally
pass local Naga. Naga is not native GPU execution. All jobs terminal/exit0,
zero GPU errors, and ownership is disposed. Artifacts use authenticated sibling
references instead of recopying existing character textures and scene packets.
The existing owned dense owner also executes again:64 retained physical frames,
three in-flight packets and six epoch cuts, all19non-report artifacts byte-exact
to the original. `optical-sparse-owned-default-20261108` pins the current owner.
The initial broad run exposed only the old strict owner-source receipt; it was
updated only after this actual unchanged-default replay, not exempted globally.

Final full Node suite:4960pass/38skip/zero failures. Strengthened sparse receipt
checks independently require exactly105full comparisons,60guide comparisons
and15captured empty-history frames; their final3/3 focused tests also pass.
Independent read-only review found no shader/owner/lifetime blocker and prompted
those explicit non-vacuity assertions. No native sparse dispatch was performed.
Production web build passes155.2s; offline Cargo check and shared pass assembly
pass. Existing Cargo warnings remain. These checks are not runtime parity.

## Remaining Integration

The caller selection is scheduling input, NOT proof of complete aperture support.
No automatic physical-work mask is implemented. It must cover hidden visibility,
disocclusions and view-dependent/reflected changes; reactive pixels or pinhole
silhouettes alone are insufficient. The fallback needs an explicitly approximate
filled reconstruction producer; reused sharp HDR is not an aperture sample.

Ordinary browser hookup still needs module registration, immutable previous posed
geometry, full-BVH character ownership replacing late raster, correct scene
layouts, submit/discard wiring and output/focus/exposure routing without duplicate
DOF/history. Planet/water/line/glass/indirect transport and asymmetric XR remain
unsupported by the dry optional graph. Ordinary3/1/16tap bokeh remains broken.
Concrete bridge owners are `env/browser/modules.mjs`, `rhi/webgpu.js`
(`drawView`, final-output and submit/discard), and `engine/character/index.js`
(previous posed geometry and exclusive primary ownership). Do not pass the
late raster output off as a physical aperture character sample.
No default UI change, production deployment, final image or100FPS acceptance.
Full original platform/game/world/water/performance goal remains active.
