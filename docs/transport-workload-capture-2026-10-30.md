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

## Follow-up Runtime Rejection And Replay

The corrected codec overlay reached actual all-ready status. Two tile5 captures
were rejected with frame/generation mismatch; no capture file was published.
Source review found afterSubmit could revalidate a previously submitted pending
readback against the NEXT frame. Added one-shot submitted ownership and a delayed
map regression test; do not weaken the original pre-submit generation checks.
Detailed mismatch diagnostics were added so a different remaining cause cannot
be hidden behind the same message. Corrected overlay4c9d002679 is now loading in
the SAME tab, with gpuBurst=1/manual controls. This fix is source-tested, not yet
runtime accepted. Existing warnings are unsupported FBX SpecularFactor/weights;
no captured GPU errors occurred during those rejected attempts.

`tools/candidates/actual-relief-replay.mjs` selects the actual captured Expand
field-query closure and keeps captured FrameUniforms/global-relief bytes. It
uses production distance-query bounds0.01..1e12, not the old synthetic camera or
40000m fixture cap. It excludes normal reconstruction, nearest-object masking
and remaining scene transport. Three tests including actual Naga PASS.
`tools/stage-actual-relief-replay.mjs` verifies AIRRAY01 and stages hashed binary
assets for `tests/actual-relief-replay-gpu.html`; the manual page reports field
root/query distribution, not FPS. No actual replay result exists yet.
## Actual GPU Capture And Replay

This supersedes earlier pending-export notes. Corrected one-shot submit handling
produced actual mono frame22/session1/tile5 at788x559. Uniform version22, relief
version23; scratch25165824B, uniforms496B, relief11833716B.5052active/60484inactive
of65536tile records. AIRRAY01 size37123236B, SHA-256
be166a56f1b46fa4d003b3f6104922f18708de519b42d69f59fc8885a7fbaf48.
ROOT evidence: actual-specular-tile5-frame22.airray.gz (13137868B compressed).
The stager accepts bounded gzip and verifies decoded sections. No f32 JSON
conversion or reconstructed packet/camera was used.

Actual GPU distance-field replay PASS/errors[]/invalid0:5052rays,3947positive
roots,75995field queries, maximum1025. Histogram:3918rays1..8queries,
732rays9..32,314rays33..128,88rays>128. This is ONE tile, excludes normal
reconstruction/nearest-object masking/other transport, and is not frame cost.
ROOT receipts actual-relief-replay-report.json and actual-relief-replay.jpg.
Use this authenticated real workload rather than synthetic axial cases to
investigate long-query tails. Whole-frame improvement remains unproved.
