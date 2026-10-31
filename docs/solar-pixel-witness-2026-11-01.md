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

## Actual Failed Pixel Captured

The same browser tab completed baseline Specular Solar in 98.697s and captured
serial232 at FOV25, 788x559. The exact previous HDR discrepancy recurred:
three RGB components at pixel346,202, green .31591796875 versus .1864013671875,
absolute .1295166015625, relative .4099690880989181. The unchanged gate is FAIL.
Both pre-Solar records are byte-identical, SHA-256
`0c39bf352a2841035b7c7c24f28983d880fedf5daf810153bbe1729c31d3b40f`.
They are eligible dry SKY: isSpecular1/applyReflection1/hit.t=-1/useShaded1,
prior leaf color zero. The recorded direction bits are
`[3166138560,1064000094,3200851521]`; do not renormalize them.

The 21,988,963-byte AIRSOL01 packet SHA-256 is
`860b304c4b7cbe91f35326d9c7383e06fd42a0e094e2a9421b231f2418ca56d6`.
It is retained losslessly in `docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz`
(10,671,355 bytes). Uniform496B, terrain1,153,432B, relief20,635,844B and
both exact Solar sources are included, independently checksummed by the codec.
Download-event observation timed out, but the actual saved file was present
and verified; no second browser download or capture was attempted.

`tools/solar-witness-body-replay.mjs` validates the production SKY branch/pins,
retains the exact input direction and resources, and selects a diagnostic
entry from the captured source. It replays ONLY the initial camera-body query
and complete atmosphere integral. It is NOT full getSkyColor: that additionally
uses sphere/box resources absent from this packet. Stage fresh fixtures with
`node tools/solar-witness-body-replay.mjs capture.airsolar NEW-directory baseline`
(or candidate), then run the existing ROOT native gpu-buffer-fixture executable.

Actual Vulkan RTX3060Ti/NVIDIA617.42 results, one dispatch per arm:

| Arm | Body Distance | Atmosphere RGBA | Errors |
| --- | --- | --- | --- |
| Baseline | -1 | .347293, .372997, .339088, .985231 | none |
| Candidate | 5227.342285m | .018946, .033070, .058716, .087855 | none |

Both completion markers passed; reports and exact fixture/input/source hashes
are retained alongside the capture. This isolates a divergent body-query result
in authentic captured inputs under Vulkan, supporting the atmosphere-clipping
hypothesis. It is not a direct browser intermediate capture, a proof which root
is geometrically correct, a complete sky replay, cost measurement or quality
waiver. The next gate is an independent signed-field existence bracket.

Twenty focused tests pass with the real retained packet and actual Naga for
both replay closures. FOV restored70, scene retired to menu, Solar panel0 and
console errors0. No new tab/server/native game window or public deployment.

## Signed-Field Diagnostic

`tools/solar-witness-root-bracket.mjs` keeps captured production functions,
evaluates their signed field at supplied endpoints and refines only an actual
positive/negative bracket. It never labels a tolerance-band return a zero.
Actual same-input Vulkan probes (both completion/error gates PASS):

- `[5226,5228]`: REJECT, both fields positive (.04460515m, .04204120m).
  This failed bracket is retained, not discarded or called a root.
- The measured local change predicts a zero farther along the ray. A separate
  `[5228,5300]` probe yields +.04204120m / -.05118361m and a 24-step refined
  distance5260.230469m, field residual -.00005416m. The same dispatch still
  reports canonical bodyMISS and explicit terrainMISS.

This is evidence of a canonical search miss relative to its own sampled field
and a roughly32.9m early candidate tolerance return on this shallow ray. It does
not certify continuity of GPU-f32 evaluations or nearest-root ownership. The
stored-coefficient CPU qualifier over `[.01,5230]` independently falls back with
`prefix-not-strictly-decreasing`; do not claim its earlier monotonic proof applies.
Both rejected/derived probe reports and fixture hashes are retained in evidence.

Next action: inspect bounded march/range control flow on this authentic ray and
repair missed-root behavior with independent reference checks. Do not simply
waive the existing HDR gate, expand source padding, repeat the unchanged capture,
or promote the candidate based on its previously measured5% fixed cost alone.
Full getSkyColor/browser intermediate/FPS/default/public/native acceptance remain
open. Thirteen focused body/bracket tests pass, including Naga and the retained
real capture; these tests are separate from the actual Vulkan observations.

Final full Node suite: 2920 total / 2894 pass / 26 skip / zero fail, 62.62s.
Read-only control-flow review identifies several possible MISS exits, including
the 1024-iteration v3 cap. A rejected overrelaxed endpoint consumes an iteration
without advancing t; that retry test precedes tolerance acceptance. Changed
directional rates/reach rephase the candidate march. A positive raw result can
also be discarded by `gravityBodySphereRootMasked`. Therefore exhaustion is
still a hypothesis; next collect terminal reason, final iteration/t/f, retries,
raw relief result and masking outcome from this retained ray before a repair.
