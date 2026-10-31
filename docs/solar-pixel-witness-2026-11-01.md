# Same-Frame Solar Pixel Witness

## Scope

Successor to the rejected HDR candidate in `solar-sky-hdr-2026-11-01.md`.
The failed view had only an HDR summary, not the exact bound resources needed
to explain its one-pixel discrepancy. This change captures those inputs;
it does not change shader math, enable the candidate, or improve production FPS.

## Implementation

- `rhi/webgpu-glass-transport.js`: explicit `diagnosticCopySource` and synchronous
  `afterStage` observer. Close the compute pass before observing each tile/stage.
  Default grouped topology and STORAGE-only scratch are unchanged. Observer
  errors invalidate the encoder; callers must discard it. No indirect mixing.
- `rhi/solar-pixel-witness.mjs`: own two 384-byte SpecularCompactPixel readbacks,
  exact 496-byte binding0, full binding16 terrain and binding18 relief buffers.
  Observe after `specularLighting`, before Solar or scratch reuse; row-major
  index `(y-tile.y)*tile.width+x-tile.x`, with no reserved record zero.
  Both arms must match one immutable tile/view cohort and the same encoder.
  Independent queue poison, explicit COPY_SRC validation, 64 MiB budget,
  all-settled bounded 15-second maps and owned-only disposal are required.
- `rhi/solar-sky-comparison.mjs`: private two-arm transport optionally owns a
  witness. Exact selected canonical/candidate Solar sources accompany it.
  Current witness admission is mono only; nonzero-eye/subrect views reject.
- `rhi/webgpu.js`, scene buffers and frame targets: explicit loopback query
  enables COPY_SRC only for the relevant uniforms/terrain/relief, including
  replacement relief buffers. Capture uses the live committed buffer getters.
  CPU uniform metadata is omitted for witness captures; GPU binding0 is truth.
- `rhi/webgpu-aerial-comparison.js`: retain the pair through HDR and witness
  readback before cleanup. Falsey errors and retirement remain observable.
- `rhi/solar-witness-packet.mjs`: AIRSOL01 stores exact resource/record/source
  bytes with ordered sections and SHA-256. Snapshot all bytes and metadata
  before asynchronous hashing, including decoder caller bytes.
- Browser QA provides a download link, not megabytes of byte arrays in DOM.
  Object URLs retire on next capture or scene abort.

## Reproduction

Use the existing private staged route with
`?qa=planet-shadows&framePerf=1&gpuPassPerf=1&solarSkyCompare=1&solarSkyWitness=346,202`.
Prepare once and compare manually after the intended view is ready.
Coordinates are render-view pixels, not CSS/screenshot pixels. They do not
guarantee the previous failed ray recurs. Only captures whose HDR analysis and
bound data identify a current discrepancy can diagnose that discrepancy.

The download is a raw pre-Solar witness, NOT a complete Solar replay fixture:
arbitrary surface branches still require other geometry/textures. Classify the
actual production branch order before attempting SKY/body-distance replay.
Resource hashes establish byte integrity, not correctness of the root solver.

## Verification And Limits

Full Node suite before final review hardening: 2904 total, 2878 pass, 26 skip,
zero fail, 59.18 seconds. After review, 25 focused tests pass, including
mutation during hashing, exact resource handles through transaction rollback,
falsey witness failure and cleanup. Assembly passes. Offline native check
passes in 8.00 seconds with 52 existing application warnings; no GPU execution.
Worker implemented stage seam and witness owner/tests; coordinator integrated
host/export. Independent review found snapshot and stereo metadata hazards;
owned snapshots and explicit mono admission address them.

Actual new browser GPU witness, image/performance acceptance and public rollout
are OPEN. The old candidate remains rejected; ordinary presentation and public
runtime are unchanged. Do not claim a performance fix from diagnostic tests.

Clean source checkpoint `599aeb39ae8446e92fb9ce3a6d67758340547ff0` built in
115.2 seconds: app `f2e198ef45`, character `cc4e5f08b1`, styles `be87a848e6`.
Private staging HTML SHA-256 is
`55e30028ee3558168bbdd4fb9457500263b849e377c5112868455b47ea904713`.
Existing Chrome tab 1570325110 is loading that exact local QA route; ordinary
root/ground documents and public deployment were not changed. Initial real
compile observed core completion and reflection warmup, glassPrepare 69.909s,
glassExpand 10.955s, then glassLighting started. No console errors at this point.
This is a LIVE unfinished GPU check, not GPU-witness acceptance or quick startup.
Continue the same tab/compiler; do not start another scene to replace waiting.
