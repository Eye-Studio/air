# Per-View Camera Solar Metadata Candidate

Isolated checkout `.air-agents/camera-solar-metadata-20261111`, commit890f909a5,
based on selected production c458166de. Default OFF. Not a deployed optimization
or FPS claim.

## Contract

`shaders/webgpu/camera-solar-metadata.mjs` preserves the exact camera-only
`opticalDepthToSun` expression and its original helper. A one-invocation GPU
producer computes the value once per view/frame, not once per sky pixel in
directPrepare. Other optical-depth queries and atmosphere transport are unchanged.
No temporal reuse, altered bias, visibility approximation or exposure change.

`rhi/webgpu-pro-pipelines.js` compiles producer/consumer within the same admitted
directPrepare job, avoiding nested admission. Producer inputs are scene UBO0,
terrain16 and relief18. Groups1/2 are empty; group3:0 stores16B. Consumer reads
the same resource as a separate-pass uniform at scene0:20. Standard storage
buffer limits remain unchanged. FrameUniforms stays496B, never expanded or used
as output. Explicit input/output aliases are rejected before bind-group creation.

`rhi/webgpu.js` allocates three distinct16B buffers for existing view slots,
retains them through scene/relief transactions and destroys them on both normal
disposal and construction failure. Every view clears the valid flag first;
unready producer leaves the original inline query active. Ready producer writes
vec4(OD,0,0,1) using the current view/generation. Bank-local WeakMaps retain exact
input ownership and cannot borrow a producer from another bank.

## Qualification

Actual owner6756 finished terminal0 in509.390s. Independent raw verifier and
archive test confirm all72stored HDR/final-image cohorts exact; all12ordinary
state images also equal the delivered reference. Producer metadata is current
and finite, with OD5836.411/35204.109/280383.594/-1 across solar states.
NO GPU/validation errors. This proves this frozen direct-camera substitution,
not ordinary browser/native acceptance.

Full-frame ABBAAB performance FAILS the existing all-state median/P95<=1.05 gate:

| State | Canonical Median ms | Candidate Median ms | Result |
| --- | ---: | ---: | --- |
| Sun0 ground | 2.818048 | 6.160384 | FAIL2.186x |
| Sun0 horizon | 88.473600 | 77.660160 | PASS0.878x |
| Sun0 sky | 30.867456 | 7.208960 | PASS0.234x |
| Sun-5 ground | 2.818048 | 3.145728 | FAIL1.116x |
| Sun10 ground | 25.559040 | 25.559040 | P95FAIL1.080x |

Do not deploy/retry this unchanged eager producer. Candidate metadata costs
~3.34ms at grazing Sun even when every primary pixel hits terrain and direct
never uses it. Actual captured directMain has one camera-sky call, guarded by
`hit.t < 0`; no hit-material consumer exists in this module. Next implement
same-frame GPU primary-miss demand after Trace and before Direct, not a camera
pitch heuristic, previous-frame cache or a lower-detail field. Keep per-eye
view bounds and generation ownership. Prove the empty-demand path skips the
expensive optical-depth query, then requalify full-frame and startup costs.

Core preparation intervals were~210s here versus~140s in the prior run. Total
509s includes extra QA canonical compilation and is NOT ordinary startup or a
controlled compiler regression measurement. Do not claim this solves NVIDIA
startup; both current preparation times remain unacceptable.

Earlier canonical helper suppressed the whole compute pass, leaving its pass
timestamp slots unwritten/stale. Do NOT use canonical camera-solar per-pass
numbers. Whole-frame timestamps still measure actual frame start/end and retain
the failing regression. Future helper retains an empty timestamped pass but
suppresses dispatch;6mock tests pass. No unchanged GPU rerun to seek a pass.

Tracked archive (three pinned CAS parents):
`docs/evidence/camera-solar-metadata-20261111/capture.json.gz`,2,016,603B,
SHA2564d53e5159e0401a9f75978a2ff2f46384e6ef3606d66a3cefb81595ffbc56751.
Retains exact loaded helper, source files, raw HDR/RGBA/metadata, failed setup
owners and original execution reports. `tests/camera-solar-archive.test.mjs`
recomputes raw analyses and all three failed performance gates independently.

Twenty focused source/mock/Naga tests pass, including two-view isolation,
terrain generation/bank changes, clearing, unsupported modes, explicit aliases,
allocation/disposal and exact shader preparation. These are NOT executed-frame
or whole-engine acceptance. Native registration/host activation is not implemented.

Root `tools/helpers/camera-solar-rhi-pair.mjs` and the explicit
AIR_ROCKET_CAMERA_SOLAR flag in `tools/rocket-rhi-frame-gpu.mjs` compare actual
full frames. Both roles retain the delivered atmosphere budget; only the direct
camera query and per-view producer differ. Canonical control suppresses producer
dispatch and restores original directPrepare source. Six ABBAAB cohorts retain
raw final RGBA, actual512x320 rgba16float output and16B metadata (valid0/1).
Stored HDR and whole-frame median/P95 gates must pass before activation.
`tools/camera-solar-evidence.mjs` independently recomputes those gates from
retained raw bytes, checks metadata flags/reserved lanes and compares delivered
physical settings/terrain/final images. It does not trust reported analysis PASS.

Independent QA review found two helper-only ownership errors: later unrelated
scene groups could overwrite the metadata paired with an earlier atmosphere
target, and second-allocation failure could leak the first readback. Both fixed;
all6mock tests pass. Metadata and HDR now publish together at atmosphere pass end,
and both allocations have guarded cleanup. The host-fixed capture loaded
the earlier helper source (retained in its provenance); its single-view frame
does not contain the counterexample or allocation failure. Do not relabel that
capture as execution of the newer helper or omit its exact retained source.

First setup owner10108 failed before GPU because localhost is not the LAN-bound
point-service listener. LAN HTTPS192.168.2.80:4173 works; no server restart or
user-tab change. Second owner28676 failed in the diagnostic VM before producer
compilation: structuredClone was missing. The shared headless host now supplies
that standard browser global, covered by loader tests. Neither failure is a
performance result; both are retained separately from owner6756 above.

## Rejected Solar Witness Shortcut

`tools/solar-witness-audit-gpu.mjs` instruments retained finite-atmosphere solar
queries on a real v4 field and a512x8 horizon strip. It preserves field and
primary-root functions, uses exact biased ray origins and tests six distances.
Its engineering F32 margin is NOT a conservative interval certificate. Explicit
terrain atlas/payload geometry is excluded; terrain-only primary roots are not
a full closest-scene or browser GBuffer observation.

Owner24672 finished successfully in17.263s:35,759active rays all exhausted the
canonical1024steps; no weak or strong below-ground witness existed. Minimum
probed fields remain positive (~1.22..3.66m): nearly tangent rays stay above
terrain. Therefore this shortcut cannot eliminate these retained queries; do
not retry or promote it unchanged.9/9buffers released, validation popped,
queue completed, device destroyed, no errors.

Raw21file capture: `docs/evidence/solar-witness-audit-20261111/capture.json.gz`,
12,848,094B, SHA256
2f11b0315a7dc6382c0ec96d1d6772f66c38d150201873fc35f12ec6565254d7.
Includes actual field, frame, WGSL, source provenance, counts/rays/results,
compilation, owner and lifecycle. Candidate qualification is explicitly false.
