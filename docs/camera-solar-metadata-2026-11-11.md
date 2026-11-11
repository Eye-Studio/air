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
and both allocations have guarded cleanup. The running host-fixed capture loaded
the earlier helper source (retained in its provenance); its single-view frame
does not contain the counterexample or allocation failure. Do not relabel that
capture as execution of the newer helper or omit its exact retained source.

First setup owner10108 failed before GPU because localhost is not the LAN-bound
point-service listener. LAN HTTPS192.168.2.80:4173 works; no server restart or
user-tab change. Second owner28676 failed in the diagnostic VM before producer
compilation: structuredClone was missing. The shared headless host now supplies
that standard browser global, covered by loader tests. Neither failure is a
performance result. A fresh host-fixed capture must supply runtime evidence.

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
