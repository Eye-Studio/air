# Character Mapped Upload Experiment

## Contract

`rhi/mapped-upload-pool.js` owns at most12 MAP_WRITE|COPY_SRC buffers and32MiB.
It copies raw input subview bytes into a mapped slot, unmaps, and records an
encoder-local copyBufferToBuffer into the existing vertex stream. Slots remap
asynchronously only AFTER that encoder is submitted; no RAF await, queue fence,
hidden pose skip or history commit. Busy/disabled pools return false and the
caller uses the original queue.writeBuffer. No optical or animation reduction.

Reserved snapshots belong to exact encoder identities. Abort destroys only
that encoder's unsubmitted slots. Dispose is idempotent; late map callbacks do
not resurrect slots. A remap rejection disables future uploads but preserves
OTHER unsubmitted encoders' buffers until submit/abort, avoiding invalidation
of already recorded copies. Allocation/copy failure and async rejection have
handled fallback paths; limits never grow to catch up with a slow GPU.

`rhi/character-pass.js` optionally stages dynamic position/normal/previous pose
(and dynamic UV) streams; static UV setup remains direct. Same remap conversion,
raw Float32 subview bits and accepted previous pose are preserved. RHI owns
afterSubmit/abort/dispose hooks. URL admission requires
framePerf=1&characterMappedUploads=1, otherwise default behavior is unchanged.

This first host experiment admits only ordinary mono, NOT stereo/graphics
comparison. Staged copies and queue writes to shared destination streams cannot
be mixed across eyes: queue writes precede the entire encoder, not the later
eye's draw. Presenter explicitly disables it for multiview; unexpected second
admitted draw fails before overwriting data. A future multiview version needs
independent per-draw destination ownership or atomic frame-wide reservations.
Do not silently enable it for VR or mistake module encoder isolation for host
stereo acceptance.

Diagnostic upload-stage-copy and upload-write are distinct wall-time subsets.
Candidate emits zero samples for the unused path, so fallback frames are not
omitted from medians. Neither subset alone establishes lower whole presentation.

## Checks And Limits

Cursor e34d5fe0 completed193.884s, exact06b8550f isolated source, two allowed
files/exit0/no violations,10mock tests. Coordinator reviewed/integrated and
fixed remap-failure invalidation of another unsubmitted encoder; added independent
counterexample plus safe-integer/aligned bounds. No paid retry or live worker.
Actual host tests cover staged/direct/staticUV/dynamic pose fallback, submission/
abort/dispose forwarding and rejection of an unexpected second staged view.
Full Node1455total/1440pass15skip0fail before one additional comparison-admission
test; focused pool/stream/presenter25pass plus the new admission check pass.
Web production build PASS.
Logs .air-agents/mapped-upload-final-js.log, mapped-upload-unit.log.
Shaders/native unchanged; no native performance claim or new native build.

First exploratory browser B1 appfd2800fdda, fixed seed0x414952/lab-front,
time12.5/FOV55/noDOF/temporal0, visible astronaut image/errors[] checked.
Native menu was initially foreground, RAF~1Hz; then minimized without closing.
GPU clock/RAF changed, so this mixed window is NOT a paired performance result.
Later controlled A0 app3e880c9844, same scene/pose and native minimized,120samples:
CPU55.30ms/present41.65ms/views35.60ms/upload-write34.65ms/GPU21.04ms,
RAF135.90ms. B2 same app3e880c9844 and120samples: CPU54.45ms/present39.30ms/
views12.90ms/upload-write2.55ms/stage-copy0.00ms/GPU21.76ms, RAF130.70ms.
Scene upload moved3.45->13.40ms; present p95 worsened101.82->112.93ms. Thus
lower local vertex-write time does NOT establish a useful whole-frame win.
Keep candidate OFF in production. Later app084405feed reports no mapping-failure
warning, but retains frequent fallback/large tail latency. No default promotion.
Fresh errors[]. User public
Rocket flight remains untouched; exclusive GPU ownership is NOT established.

Real browser copies have run, but the small-volume pool mock is not an actual
GPU byte-readback oracle. Animated-view, repeated resize/remesh, M4/Metal and
whole-game performance remain open. Actual lab-turn reverse-facing button
changed target1->-1 and visible actor pose, with no frozen geometry; errors[].
An additional bounded one-time pool snapshot separates capacity exhaustion
from map failure and missing submit ownership (unsubmitted slots).
Actual appff6b542cc6 lab-turn at120submitted frames: uploads144/busy216,
failures0/disabledfalse,12buffers/9459504bytes/available3/unsubmitted0.
This establishes bounded live allocation and capacity fallback, not a leaking
unsubmitted encoder or observed map rejection. No hidden app-state evaluation:
one-shot JSON diagnostic is read through ordinary captured console logs.
Final app image/errors[] verified; returned QA4445 to MENU. Native3828 remains
MENU and was minimized (not closed); server15260/userRocket4372 preserved.

Next experiment must address frame-level admission BEFORE scene uploads and
use atomic staging reservations, not merely add more buffers or resurrect the
rejected queue-fence/completion-budget/empty-submit approach. Keep simulation,
input/audio and accepted camera/pose history independent of a busy renderer.
Any production promotion still requires matched tail/whole-frame improvement.
Keep default OFF until evidence warrants it.
Full original game/platform/water/world/rocket/XR objective remains ACTIVE.
