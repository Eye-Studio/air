# Character Presentation CPU Attribution

## Delivered Diagnostic Contract

`env/browser/presenter.js::composeViewCharacter` measures prepare, encode and
history only when `presentFrame(...,{measureCpu:true})` is requested. These are
SUBSETS of the existing views phase, not additional frame time. Prepare includes
`resolveCharacterDraw/createForView`; history is `notePresentedView` only.

Optional timings flow through `rhi/webgpu.js::drawCharacter` (scene/focus copies,
surface call, final Output dispatch) into `rhi/character-pass.js::draw`. Its
upload subset separates CPU gathering/conversion from actual queue.writeBuffer
wall time, and separately records uniform-write and bind-group construction.
Ordinary rendering performs no new clock reads, copies, GPU commands or result
allocations. Same full mesh, four original vertex streams and shader layouts,
static UV contract, previous pose, silhouettes, optics and per-eye uniforms.

`env/browser/app.js` forwards the result to bounded120-sample rings, with finite
nonnegative known labels only. Zero is a measured unused operation, not missing
GPU support. Character-stat reset clears these rings. Panel labels say subset;
never add their medians together or double-count upload inside surface/encode.
Mock clock tests execute mono/stereo, unchanged call order, disabled clocks,
known-label filtering/reset and actual character-pass writes with original
subarray identity/payload. Native implementation is unchanged.

## Measurements And Rejected Candidate

Chrome3 existing QA4445, ordinary Orbit/LAN HTTPS4173, viewport1689x1275,
visible/focus=true. Initial app.918112eb15 full-ready rolling120: CPUviews39.15ms,
character prepare0.00/encode38.90/history0.00ms, GPU54.07ms. No new tab or server;
native5524 remained MENU, user's public Rocket4372 untouched. Console errors[].

Finer app.d42d835c30: CPU character surface19.80ms/upload18.15ms; copies and
final-output near0. app.51890b6628 full-ready120: CPU present56.20ms,
views46.70ms, character surface46.35/upload40.45/upload-write40.35ms;
GPU54.13/Glass46.01ms. No upload-pack sample: ordinary Float32 views used the
direct-write path. These windows vary; do not claim one stable per-frame cost.
Actual queue.writeBuffer wall time, not CPU view matrix preparation, dominates
this observed interval. This does not prove driver waits vs IPC/backpressure or
which buffer's reuse causes a stall.

REJECTED single-dynamic-buffer batch candidate app.bd2068a6c2:
positions/normals/previous pose retained in three contiguous ranges with one
write, UV separate. Host payload/offset/conversion/remap/retirement tests passed;
ordinary image retained astronaut/ribs/atmospheric limb, full-ready/errors[].
But full120 samples: upload2.40ms (pack0.30/write2.10), surface51.25ms,
views51.40ms, present74.65ms, scene-upload16.80ms, GPU54.30ms. Reducing the local
upload metric did NOT improve whole presentation; delay migrated outside that
subset. All batch implementation, query switch and its candidate-only tests
were removed manually before delivery. Original separate-stream behavior stays.
Do not revive this as an accepted optimization or report a10x game speedup.

Cursor read-only audit28da7bb3: exactdfbb9f41 isolated root,126.685s/exit0,
no edits/violations/retry. It located dynamic stream writes and matrix-only view
preparation; runtime attribution belongs to coordinator. Source-only suggested
once-per-pose upload does not solve the ordinary mono animated case, which has
a new pose every frame. Do not skip mutable poses/UVs by array identity.

## Next Acceptance Gate

Investigate bounded asynchronous GPU frame admission and upload ownership, not
another local memcpy shortcut. No production queue-completion wait may block
RAF, controls or the UI. Preserve simulation independently of render admission;
busy frames must not commit previous-pose/camera history or publish partial
shadow data. Device loss/disposal/rejected completion and stereo/compare ownership
need executable tests. Buffer rotation is a hypothesis, not proof of a fix;
queue ordering currently preserves correctness, so do not label it corrupted.
First inspect final uniform-write/bind-group evidence to locate migrated cost.
Final restored control app.b4aa849bb0 full-ready120: GPU54.26ms,
present59.30/views46.90/upload-write44.20ms, uniform-write0.00ms and bind-group
0.00ms. A later window had upload-write34.90ms. Actor/ribs/limb image and
errors[] verified; returned MENU with actual AX. This rules out matrix work,
scene copies and ordinary uniform/bind-group construction as the dominant
restored-control boundary; it does not locate the rejected batch's migrated
stall because those extra two counters were added only after its removal.
Glass GPU/quality, native parity, water/world/rocket/XR and overall FPS gates
remain open. Diagnostic progress is not an accepted performance optimization.

Final source tests: `npm test`1395total/1380pass/15skip/0fail; targeted character
stream/presenter tests pass; production web build and `git diff --check` pass.
Logs `.air-agents/character-present-final-tests.log`. Prior runtime dfbb9f41 is
PUBLIC VERIFIED exact clean revision/bundles/UI assets, builtAt
2026-10-25T21:17:29.748Z; this is delivery evidence, not public GPU acceptance.
