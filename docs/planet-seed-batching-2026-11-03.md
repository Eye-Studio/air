# Body-split terrain draw batching

Candidate only, successor to interpolation LOD commit 466ab290. Not a public
release or a measured FPS improvement.

## Method

`rhi/planet-mesh-seed-pass.mjs` now exposes `encodeBatch`. All body-split mesh
vertices use the same camera/body high-low frame, independent of mesh anchor.
Resolve every handle before writing uniforms or opening a render pass. A dense
or sparse invalid handle list rejects without recording partial commands.
Anchor-relative multi-mesh batches reject because their uniforms differ.

One frame slot and bind group per batch/view, one render pass, unchanged ordered
vertex/index bindings and indexed draws. Slots reset only at beginFrame, not at
each eye: both eye buffers survive until submission. Existing clear/load,
reverse depth, viewport/scissor, mirrored winding and timestamp descriptor
semantics are retained. Single encode delegates to a one-element batch.
`rhi/primary-planet-seed-resource.mjs` submits an admitted complete cover as one
batch per view. Upload/release/fence ownership is unchanged. No WGSL changes.

## Verification

Mock command test uses 357 chunks and two eyes: two passes, two distinct frame
buffers, 714 draws, one bind group per eye. Invalid sparse arrays are included.
Independent Codex read-only review found the sparse-array hole; fixed using
Array.from rather than Array.map. Reviewer ran no tests or GPU measurements.

Full suite before the sparse-array correction: 3766 total, 3734 pass, 32 skip,
zero failure, 46.161 seconds with the existing Naga validator enabled.
After correction: both focused files, 33 pass, zero skip/failure, including Naga.

```text
node --test tests/planet-mesh-seed-pass.test.mjs tests/primary-planet-seed-resource.test.mjs
```

Current-source QA app hash 2b20faf994, worker b98aa7eba3, staged on the existing
HTTPS4173 server at tests/primary-game-20261103. Explicit private flags:
scene=earth&framePerf=1&gpuPassPerf=1&planetPrimary=1&planetInterpolation=1.
Live startup observed Trace pipeline still compiling at 25.6s. Free view47
stabilized and plan3 installed planet-mesh-1 with357chunks/source1. Actual
planet-mesh-seed timestamp: median0.59ms/p950.66ms over43 samples in the saved
image. This is the complete single batched pass, not the former truncated357
pass timer. No captured console errors. Evidence: docs/evidence/planet-seed-batching-2026-11-03/.
The final image is BLACK (HDR meter0.000100); not visually accepted, regardless
of installed status. Canonical direct-light/atmosphere came online while FPS
and RAF varied widely, so no controlled total-frame/FPS gain claim.
Final full suite after correction:3766total/3734PASS/32skip/0fail/45.840s.
The existing QA tab was returned to menu to stop scene work.

Next: diagnose the black canonical image before promotion; bounded current-view reuse
to address handheld camera invalidation. Source-error bounds, not arbitrary view
tolerances, must establish reuse. Full goal and native parity remain open.
