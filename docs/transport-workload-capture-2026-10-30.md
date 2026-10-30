# Actual Transport Workload Capture

## Purpose And Scope

The closed relief-range trials used heavily axial synthetic rays and did not
improve whole-frame performance. Capture actual SpecularPrepare outputs before
tuning another acceleration candidate. This tooling is NOT a performance fix,
not a full-frame distribution, and not a public release candidate.

## Implementation

- `tools/candidates/transport-workload-host.mjs` wraps local profiled mono
  `/ground/` ownership. It adds COPY_SRC only to existing scratch, tile parameter
  and published relief buffers; shaders, layouts and storage counts are unchanged.
- Copies run after the selected actual Prepare pass and before Expand/tile reuse
  on the same encoder. Actual cache pipeline identity matches captured Prepare
  and Expand source. Uniform bytes are cloned after the canonical writer.
- `transport-workload-owner.mjs` owns only three bounded staging buffers. Mapping
  starts after successful original endFrame/submit. Frame/session/resize/uniform
  and relief generation must match; summary layouts and stereo are rejected.
  Failed submit, resize, retirement, device loss and timeout discard the request.
- `transport-workload-binary.mjs` stores AIRRAY01 with SHA-256 per section, strict
  sizes, owned bytes and schema validation. f32 bits survive unchanged, including
  signed zero. Extraction uses actual manifest offsets, includes record0 and
  rejects nonfinite active rays; inactive records are ignored.
- One selected tile is exported, with actual published relief bytes, uniforms,
  sources and manifest. No post-submit hit-texture reconstruction is used.

## Reproduction And Evidence

Run `node --test tests/transport-workload-owner.test.mjs tests/transport-workload-binary.test.mjs tests/transport-workload-host.test.mjs`.
18 tests pass. Independent Codex review reproduced asynchronous export after
scene retirement; coordinator fixed publication and stale-error ownership and
independently reran the suite. Tests exercise real transport/uniform signatures,
frozen facades/transactions, copy order, submit failure, rollback, resize/reentry,
generation changes, poisoning, bounds, corruption and exact binary round trip.

Stage tools only with `node tools/stage-transport-workload-qa.mjs <served-dist>`.
Reuse `/ground/transport-workload-runtime.html?qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuStagePerf=specular&gpuBurstStart=manual`.
Ensure reflections are enabled before capture. The ordinary build-info and
bundles remain unchanged. The stager requires a clean base artifact.

Actual Chrome/NVIDIA run is still compiling the existing reflection warmup;
no GPU capture file or performance acceptance exists yet. The first loaded
overlay predates the codec metadata/cancellation fixes and must be replaced
ONLY after the current compiler reaches terminal state. Do not restart a live
compiler just because observation times out. Do not call unit mocks GPU proof.

Next: stage corrected overlay, capture a named actual tile, verify exported
packet/source hashes and eligible ray distribution, then replay the real field
queries. Any candidate still requires whole-frame and ordinary image acceptance
before main promotion. All original goal gates remain open.
