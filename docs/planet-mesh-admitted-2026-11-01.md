# Admitted Mesh Header And Executed Mask Gate

## Implementation

Research source `640b8212d596dafa4f8707788d831222d6a6c58c` changes
`shaders/webgpu/planet-mesh-body-adapter.mjs`: the exclusive body adapter retains
the full aggregate header validation, then calls TLAS directly. This avoids
inlining the same validation twice. Original world origin still reaches each
masked leaf explicitly; the camera-relative origin is used only for geometry.
Default and nonexclusive shader output are unchanged. This remains source-only:
there is no exclusive RHI bank or public/native runtime selection.

## Actual Production Compilation

The existing Chrome QA tab ran ONE changed full SpecularSolarLighting pipeline
using the real layouts. Frozen fixture revision is the source commit above.
Source: 68850 bytes, SHA-256
`a86bd6eace34baf6ad744f1f91f35dd98181217cffd1b9bc1edbc9e930aeb678`.
Fixture SHA-256:
`2de50cd29b2615e2b30edfcd48c975719e7bea0b99ce5cc8f6534ca771fa779c`.

NVIDIA Ampere: semantic validation 16.4 ms, total pipeline creation
**5613.7 ms**, errors `[]`. Pipeline validation PASS, but the unchanged
<=5000 ms continuation cost gate **FAIL / REJECTED_COST**. Prior 5903.3 ms
and historical 525163 ms results are not rerun or treated as controlled pairs.
No cold-cache, dispatch, image, FPS, or game-startup claim follows.

`tools/planet-mesh-compile-analysis.mjs` authenticates fixture/source/report
identity and separates completion from cost. It rejects malformed timing,
missing/error/extra results and changed source. Threshold cannot be waived by
a caller option. Tests retain the exact 5000 ms boundary and negative controls.

## Actual Masked GPU Execution

`tools/planet-mesh-masked-rays.mjs` stages the actual shared aggregate/TLAS/BLAS
generator and independently checks ten authored plane rays. The cases exercise
masked-nearest/later-visible hits within one BLAS and across chunks, all-masked
misses, 10 mm admission, strict max distance, backwards misses and any-hit.
Three view slots include camera x=2^24 with original world x=0.25; reconstructing
that world origin from f32 relative coordinates would lose the quarter metre
and change mask ownership.

Actual WebGPU readback: **10/10 PASS**, errors `[]`, one pipeline, eight buffers
allocated/destroyed and device destroyed. Omitted dispatch preserves poisoned
NaNs; invalid header produces explicit misses with completion markers. Report
identity/input hashes, barycentrics, distance, triangle/chunk ownership and any-hit
are checked by the analyzer. This uses a controlled footprint callback, NOT the
real terrain mask sampler or a canonical-field approximation certificate.

## Reproduction And Limits

Raw compile report, immutable fixture/HTML, analysis and screenshot are in
`docs/evidence/planet-mesh-admitted-2026-11-01/`. Masked fixture binary inputs,
WGSL and HTML are retained under its `masked-fixture/` directory. To analyze:

```text
node tools/planet-mesh-masked-rays.mjs analyze docs/evidence/planet-mesh-admitted-2026-11-01/masked-gpu-report.json
node --test tests/planet-mesh-masked-rays.test.mjs tests/planet-mesh-compile-analysis.test.mjs
```

Focused new harness/analyzer tests: 11/11 PASS. Earlier source integration
checks: 41/41 PASS including all eleven complete production Naga modules.
Full suite: 3316 tests, 3284 PASS, 32 skipped, zero failures, 95.49 seconds;
terminal output retained in `full-tests.log`. No new production bundle build or
native application run was performed in this checkpoint.

Still open: startup cost gate, atomic ready-geometry/exclusive-bank transitions,
source approximation/LOD normals, moving HDR, full-scene GPU cost, native data
ownership and public promotion. A successful numeric query does not close any
of these gates. Do not rerun the same shader or these rays unchanged.

## Independent Host Admission Audit

Codex explorer Faraday reviewed the current host lifecycle read-only; no
duplicate implementation or paid retry. Existing bank keys include only relief
source/cloud capability. Geometry-source identity is absent. Required optional
families must catch up before switching, and all participating view headers must
be valid before any exclusive commands are encoded.

Invalidations occur through explicit mesh invalidation, direct global-relief
upload, transactional relief commit and residency requests (source/radius/LOD).
Relief rollback can restore old mesh validity. Any admission must coordinate
these paths with binding groups, resource lifetime, source identity, temporal
reset and cancellation; simply forwarding the exclusive source flag is unsafe.
Source-priority retirement must continue to fence actual submitted work.

Primary integration paths: `rhi/webgpu-pro-pipelines.js` bank creation/compiler
admission/relief transactions; `rhi/webgpu.js` mesh and relief transactions;
`rhi/webgpu-scene-buffers.js` validity ownership;
`env/browser/planet-mesh-scene-port.mjs` preparation signals; and
`engine/terrain/planet-mesh-scene-residency.mjs` readiness/publication.
Native still lacks the aggregate data owner.

Keeping a mandatory precompiled canonical escape bank would preserve correctness
but also retain its expensive startup. Therefore that audit is NOT an accepted
startup solution: resolve retained-source/cohort ownership or another bounded
fallback before adopting a dual-bank implementation. No partial bank was added.
