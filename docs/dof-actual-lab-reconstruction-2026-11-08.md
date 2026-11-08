# Actual Lab Reconstruction

## Why This Test

The published sparse gather produces translated contours at strong defocus.
The full physical one-sample path instead has severe moving grain, and its
measured scheduling improvement does not make it an accepted replacement.
Test the existing source-coherent split reconstruction on actual sharp Lab HDR
before increasing whole-scene ray/sample counts or promoting either path.

This is not a synthetic sphere render or generated concept art. Inputs use the
authored31 spheres,8 boxes,2 line lamps, full94,800-triangle character BVH,
real character/parquet/plaster textures and captured frame16/32/48 uniforms.
The frames include actor translation, pose and camera changes. They are three
independent snapshots, NOT a motion/history sequence acceptance.

## Sources And Method

`tools/optical-lab-sharp-gpu.mjs` authenticates the retained moving-Lab archive
through `tools/helpers/optical-evidence-reader.mjs`, including compressed sibling
artifacts. Realpath confinement rejects traversal and links outside the evidence
root; stored and raw sizes/hashes are checked independently, with bounded gzip.

The producer executes the existing full-view central primary and12 bounded
128x128 continuation tiles with Direct/Specular/Glossy. Every call has
`center:true` and the same owner primary ticket. The full aperture/focus uniforms
are unchanged; the canonical center entry publishes zero lens offsets. All
163,840 lens-state pairs per frame are checked zero. Raw final transport,
metric Hit0, material Hit2 and uniforms are retained. No exposure, final optics,
post DOF or temporal accumulation is applied to this sharp HDR.

`tools/dof-lab-reconstruction-gpu.mjs` uploads those exact sharp HDR/depth buffers
and compares the literal ordinary Multiply gather bodies with the existing
shared split owner. The isolated old operator uses the canonical CoC helper;
centered mono UVs match the captured zero coverage/eye-offset case. Both sides
bypass finishOptics equally. This is not the whole ordinary output pipeline.

The split chain is coherent prefilter, five area mip reductions, separate
fine/coarse source-area gathers, reconstruction and near/far composite. It
retains per-source radius/energy rather than shifted copies of the sharp image.
Previous1280 impulse/phase/transition controls remain in
`docs/dof-split-resolution-2026-11-07.md`; these actual images supplement them,
not replace their numeric gates.

All three split selectors currently execute ONE deterministic operator and are
byte-identical. This test does not claim three distinct method implementations.
Hidden geometry cannot be reconstructed from these single-layer inputs. Near
background filling remains an approximation requiring separate visibility work.
The existing engine's radial focus convention is preserved, not silently changed
to an axial photographic focal plane.

## Focus And Image Results

At authored aperture0.3m/focus4m, manual inspection of actual GPU PNGs shows a
connected smooth blur instead of the sparse displaced edges. No physical-sample
grain is introduced. This is a useful actual-scene observation, not a complete
pointwise/occlusion/ordinary image acceptance.

A separate explicit focus control keeps aperture/FOV unchanged. Its pixel is
selected from actual character material flags near the character bounds center.
Focus equals that pixel's captured metric depth:2.8493502m,2.8675470m and
2.8654876m for frames16/32/48. The selected RGB remains BIT-EXACT with sharp HDR
in all three cases; the background remains visibly defocused. The method is not
merely applying a uniform blur. Alpha is preserved for every output pixel and
the borrowed sharp HDR is read back unchanged.

## Timing Scope

Hardware D3D12 NVIDIA GeForce RTX3060Ti/Ampere, driver32.0.16.2114. Each case has
two warmups followed by eight measured consecutive submissions, using raw GPU
timestamp queries around the complete reconstruction chain. Authored-focus
split medians are1.376256-1.441792ms; character-focus2.097152-2.129920ms at512x320.
The latter redistributes near/far work and is not a method performance ranking.

Intervals EXCLUDE sharp scene rendering, uniform upload, display transfer,
readback, reactive/history passes and app/UI/simulation. They are NOT game FPS,
total DOF cost or an A/B speedup claim. The sparse baseline sometimes quantizes
to0 with the65,536ns timestamp quantum; that does NOT mean zero cost. No timing
ratio to that baseline is accepted.

The six owner stages prepared in7.7-40.1ms each in this execution (about123ms
summed host preparation). Driver caches were not reset: this is not portable
cold-compilation evidence and says nothing about the large scene shaders.

## Lifecycle And Evidence

All GPU children are hidden, serialized and bounded by the established6GiB/
120s/4GiB-free/256MiB guards. Executed producer and consumer jobs terminate with
exit0 and no validation/uncaptured errors. The first consumer build failed on
the reserved WGSL identifier `target`; diagnostics were made readable and the
identifier changed to `gatherOutput` before the successful run. This was a QA
wrapper defect, not a production shader fix. No failed run is relabelled passed.

Independent review found that an exception between beginFrame and submission
could leave the owner open. Consumer cleanup now distinguishes abandoned from
submitted encoders, discards only unsubmitted frames, fences submitted work and
preserves original failures when cleanup also fails. All normal owned resources
are disposed; the packer/receipt tests authenticate the actual output records.

`tools/pack-optical-lab-reconstruction.mjs` packages the actual producer and
consumer outputs into `docs/evidence/dof-actual-lab-reconstruction-qualified-20261108/`.
Every input report pin is checked before packing; content-addressed gzip blobs
deduplicate repeated inputs, shader text and identical selector outputs. Shared
BVHs/textures authenticate against the preceding Lab archive instead of being
committed again. The initial untracked packaging draft is not the qualified root.
The qualified package uses15,667,627 stored bytes and41 authenticated references
to prior artifacts, instead of duplicating the41.37MB initial draft.
`tests/dof-lab-reconstruction-evidence.test.mjs` rederives timing/readback/source
and focus controls from those bytes, rather than trusting acceptance flags.

## Remaining Work

No default, production, native or XR route changed here. Existing localhost
`?layeredDof=split` remains a QA route, not an accepted fix. Need ordinary moving
images with late character/rigid/atmosphere/water HDR, depth discontinuities and
hidden-background handling, actual history/reactive integration, complete frame
budget, distinct method policy and native execution. The screenshot bug is NOT
closed and no production deployment is claimed. All original full-goal gates
remain active, including Earth performance/data, water and platform parity.

## Integration Check

All12 focused reader/source/actual-GPU-receipt tests pass. The full Node suite
with concurrency2/dot reporter completes with exit0, and the11 shared production
pass assemblies still pass. Independent read-only review found no additional
actionable issue. New code is QA tooling/receipts only: production shader/RHI/
app paths are unchanged, so no web/native rebuild or deployment is claimed.
The existing localhost HTTPS server and last checked runtime build remain.

The active handoff was reduced from868 to85 lines; the complete prior text is
preserved in `docs/history/agent-status-through-2026-11-08-optical-reconstruction.md`.
The full goal remains in `platform-parity-goal.md`, not the shorter handoff.
