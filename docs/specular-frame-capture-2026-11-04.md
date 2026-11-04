# Actual Single-Frame Specular Capture

Successor: `docs/specular-native-replay-2026-11-04.md` now passes unchanged
Vulkan replay of this overview twice, with exact full-output comparison and
omission/used-input controls. Useful reflected-ground path remains open; read
that successor before treating the replay NEXT below as wholly unimplemented.

## Implementation

`rhi/specular-frame-capture.mjs` owns one explicit mono request. At the actual
transport encoder boundary it snapshots all group0/group1 inputs and the real
group2 scratch/parameter buffers; after the complete tile-major transport it
copies group1:9 (fxTemp). Mapping starts only after that encoder is submitted.
Readback batches respect the device maxBufferSize and a combined 512 MiB budget;
the diagnostic UI separately permits an explicit 1 GiB budget. No resizing,
partial resource substitution or quality reduction satisfies this request.

`rhi/webgpu-pro-pipelines.js` retains the exact final successfully compiled WGSL,
entry point and explicit bind-group layouts when captureReadback is enabled.
The getter uses the active cloud/relief bank, never regenerates its shaders, and
rejects incomplete/retired banks. Ordinary owners retain no capture manifest.
`rhi/webgpu-glass-transport.js` records the actual tile plan, schedule, Z depths,
pass grouping and group2 GPU handles outside its compute-pass boundaries.
`rhi/webgpu-frame-targets.js` routes the callback without changing dispatch order.

`rhi/webgpu.js` connects request, selected-view bindings, frame serial, actual
submission, abort and disposal. A requested diagnostic frame bypasses only the
scene-reuse skip. Every mapped sibling and validation scope must settle before
readback retirement; borrowed resources are never destroyed by the controller.
Independent source review found two races: concurrent lazy requests could create
two owners, and a later stereo frame could cancel a previous mono map. Creation
is now serialized; cancellation is encoder-scoped. Both have regression tests.

`env/browser/specular-capture-qa.mjs` enables capture only with exact single
framePerf=1/specularCapture=1 flags on loopback, not LAN/public. It does not start
GPU copies automatically. Scene exit revokes the download URL/removes the panel.
`rhi/specular-capture-file.mjs` stores AIRSPC01 framing, bounded JSON metadata and
raw payload bytes. Its decoder checks framing/contiguous ranges, not GPU replay.
`tools/inspect-specular-capture.mjs FILE [OUTPUT.json]` records file/source/part
SHA-256 hashes, dimensions, layouts and finite half-word inventory without
embedding the raw 434 MB payload in Git.

`rhi/specular-capture-validation.mjs` is a separate CPU admission layer, used by
the inventory CLI, not ordinary rendering. It rejects duplicate/missing bindings,
wrong byte extents, incomplete mip/layer/view coverage, incompatible descriptor
kinds, malformed sampler/layouts, schedule mismatches and invalid scratch/parameter
capacities. A rectangle-edge sweep verifies complete nonoverlapping tile coverage
without a pixel mask; real packed parameter words, dynamic offsets and XYZ dispatch
dimensions are checked. It labels the current16-byte parameter binding as derived
from source. It does not compile WGSL, prove alias identity, check device-specific
features/limits or execute a replay. One narrow Codex worker implemented it and50
focused checks (including opt-in real-file smoke); coordinator reviewed/integrated.

## Real Browser Observation

Used existing HTTPS PID16564 and Chrome browser4/tab1570324723 at exclusive
`/tests/specular-frame-capture-20261104-v1/?qa=planet-space&framePerf=1&specularCapture=1`.
The regular ROOT/dist entrypoint was NOT replaced. Actual v1 bundle identity:
app.decc0043ac / character.b45de84345 / styles.be87a848e6. That live build preceded
the two host race fixes; those fixes are covered by unit reproducers, not claimed
as live-v1 runtime evidence. No shader/source/layout change separates them.

The existing cold compile completed; no timeout-triggered restart was used.
Observed compiler durations include glassPrepare82227 ms, specularExpand14665 ms,
specularLighting30288 ms and specularSolarLighting123223 ms. This precision QA
eagerly warms reflections: it is not ordinary startup/FPS acceptance, nor proof
of the underlying compiler/backend cause. During the unfocused/throttled run,
RAF intervals were approximately1008 ms; GPU encoder medians around65-68 ms
are not a foreground performance comparison.

Clicked one explicit capture at the default512 MiB budget. The UI reported
frame582, slot0, full788x559 target, reliefSourceCapability=full/cloudTransport=false,
five compiled stages,26inputs,1output,12tiles and433940241 file bytes. Saved file:
`C:/Users/f-sai/Downloads/ground-specular-frame-582.airspc`.
SHA-256 `577dbfb2361a33e0699a333f712e4ea95ff1861bf44cb55acf63189ac9af80e1`.
The browser download event observer timed out, but the completed file existed at
the expected path/length and decoded successfully; it was not downloaded twice.
Tracked inventory: `docs/evidence/specular-frame-capture-20261104.json`.

Actual plan:384-byte records,65536 capacity,25165824-byte scratch,3072-byte tile
parameters,256-byte parameter stride,256-pixel interior tile edges. All five
stages use depth1; Compose alone uses read-only scratch. The output has no
nonfinite half words. Its bytes equal incoming group1:8 in this orbital overview:
this is a valid complete capture, but NOT a useful reflected-contribution witness
or proof that omitted reflection work would be detected. This limitation must
remain visible when constructing the canonical replay tests.

No GPU validation error was reported by the capture scope or console. Two FBX
warnings remain: unsupported SpecularFactor and more than four skin weights.
The actual scene showed Earth imagery/atmosphere; after file verification it was
returned to the existing game menu, retiring the diagnostic capture URL/scene.
Native package/menu and the public runtime were not changed.

## Checks And Open Gates

Reviewed-source full Node suite:3151total/3100PASS/51skips/0fail,59060.1323 ms.
Reviewed npm build:PASS, web step118.6 s, app.f39e493984 /character.173cd941e2 /
styles.be87a848e6, on9ecce547 plus local changes. This is NOT the live v1 build
or a published revision. Two subsequent inventory tests pass independently.
No Cargo/WGSL-math/native runtime test is claimed for this host-only change.

Final checkpoint suite after semantic admission/inventory additions:
3203total/3151PASS/52skips/0fail,58134.7811 ms. The additional skip is the explicit
real AIRSPC01 smoke, separately executed with AIR_SPECULAR_CAPTURE_SMOKE pointing
to the saved file. CPU admission also passes through the inventory CLI on that
same hash. These tooling/test-only additions do not change the reviewed app bundle.

Independent replay audit found no existing AIRSPC01 full-frame consumer. Do not
reuse native transport_tile_plan.rs to regenerate a plan: its128-edge constraint
differs from this real256-edge capture. Replay must consume captured tiles and
parameter bytes. Group2:1 binds size16 with a dynamic offset, NOT the whole3072
bytes; this is a derived current-source contract, not explicit file metadata.
Buffer allocation alias identities are not encoded; current selected bindings
are separate source-owner allocations. Future aliasing needs explicit metadata.

Next: semantic admission before GPU allocation, exact source/layout/resource
reconstruction, repeated unchanged replay with restored inputs, poisoned output,
complete-output comparison plus omission/changed-input controls. A reflected
ground-level view is also needed for useful-path coverage. Only then can hardware
profiling/optimization be accepted. No FPS fix, native parity, default promotion,
store readiness or full goal completion follows from this diagnostic milestone.
Pending Nsight license/install approval remains separate; no install was run.
