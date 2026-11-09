# Staged Point-Sky Frontend Integration

## Implementation

`rhi/webgpu-point-sky-indirect.mjs:createWebGPUPointSkyIndirect` connects the
unchanged bounded point-sky producer to the admitted G2 indirect consumer.
`prepare` lazily assembles/compiles four unique producer kernels plus the
consumer. Compiler requests carry their actual binding descriptors. It owns
bounded consumer domain buffers, snapshots512B uniforms/F64 origin and borrows
the actual scene-buffer terrain/relief epochs. Producer dispatch precedes the
consumer in the same encoder; no awaits or implicit compilation in encode.

The constructor REQUIRES a trusted `packInput` policy callback. This is a host/
world policy seam, not a new global-relief qualification. The callback returns
null for unsupported frames or an80B packet. The controller checks descriptor/
uploaded-frame coherence, exact field config/profile, finite bounded domains,
resource cap, and geometry snapshot shape. It does not invent a qualification
from the three previously sampled positions. No scene authors this input yet.

Null policy/capacity/unready/lost/stale frame returns false so the caller uses
canonical transport. Exceptions after encoding poison that encoder: discard the
whole encoder, never append fallback/retry. Submit registration is synchronous;
producer and consumer resources stay busy until both queue fences settle. Failed
fences quarantine until device loss. Discard frees unsubmitted work only;
dispose drains preparation/in-flight work before destroying domain resources.

Browser module registration exposes `EnginePointSkyIndirect`. Pro explicit
`preparePointSkyIndirect({packInput,bodyRadius,maxResources})` pins its source
bank and uses central compiler admission/pipeline cache with exact layouts.
Different cloud/source banks cannot borrow the prepared variant. All3single-
point fusion source sites use the same clear/dry/opt-out policy. Stop drains
the new preparation along with existing compiler jobs.

The RHI snapshots uniforms only AFTER the final aerial-selection upload and
gets geometry directly from `sceneBuffers.getGeometrySnapshot()`. Caller-supplied
uniform/geometry fields cannot override these owned values. Targets bind their
own encoder/scene/indirect groups and select one staged variant or canonical
pass, never both. Existing abort/submit/dispose hooks retire both old and staged
owners, even if one throws; no resource may retire early because its sibling
failed first. Default rendering requests no new owner or GPU allocations.

## Verification

18actual-controller mocked tests cover cap, geometry epoch invalidation, exact
frame/domain snapshots, malformed policies, partial prefix/consumer/bind-group
failures, same-encoder retry rejection, mixed queue-fence failure/loss, disposal
during preparation and latched compilation failure. Host tests run actual Pro,
target dispatcher and extracted RHI seam for source-bank/cache descriptors,
owned inputs, final-upload ordering, synchronous submission and fallback.

Independent review found deferred submit registration and too-early uniform
capture; both fixed and regression-tested before closing this checkpoint.
Initial full suite5631pass/1fail exposed the old2-site fusion guard assertion;
new third source now has the identical guard, and the count assertion explicitly
covers all3. This failed run is not presented as a successful full check.
Final full suite5632pass/38skip/0fail124.574s; focused43pass then1archive test.
Final web build passes129.3s: app.7439a3d912.js and character.5391e2994d.js,
dirtya8f7a2356 snapshot. This is local dist output, not a LAN/public verification.

`tools/validate-point-sky-controller.mjs <fresh-absolute-output-dir>` captures
the ACTUAL controller prepare compiler requests using dummy layout adapters and
feeds all5WGSL modules to existing native Naga validator. Retained modules/hashes
and report: `docs/evidence/point-sky-frontend-naga-20261109`. This is source/Naga
validation ONLY, not GPU bind-group/pipeline/dispatch/image/FPS evidence. Default
graph/producer/geometry-key bytes are unchanged and prior archives still pass.
Historical RHI authentication reverses ONLY the two reviewed host additions
with pinned before/after hashes; no old evidence was repinned as a new GPU run.

## Open Gates

No ordinary browser/native run or new controller GPU execution is claimed.
Previous accepted numeric off-node/Sun and producer reuse GPU evidence remain
separate; they do not qualify this composed frontend or full-frame cost.
The consumer still contains exact fallback transport (107921B in retained
generic source), so small producer kernels alone do NOT prove fast driver
compilation. Measure/split that fallback before claiming short startup; do not
repeat the historical monolithic120s-cap experiment unchanged.

This explicit API is not automatically enabled and has no new scene admission,
continuous spatial/point/cloud/twilight qualification or public deployment.
Wider spatial validation remains next, along with actual staged consumer GPU
compile/dispatch, whole-frame producer-inclusive timing and browser visuals.
The full active goal, including water/optics/forest/native/mobile/XR, is intact.
