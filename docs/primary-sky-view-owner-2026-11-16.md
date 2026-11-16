# Primary Sky View State Owner

Status: OFF resource integration candidate. Not registered in the main RHI.

The existing `shaders/webgpu/primary-sky-view-split.mjs` factors camera-common
Sun visibility and transmittance into16B at group3/binding0. Ray-dependent
atmospheric integration stays in the consumer. Earlier isolated sky-image
evidence had mixed day/night cost; it does not qualify ordinary performance.

`rhi/primary-sky-view-owner.mjs` supplies one retained16B STORAGE|UNIFORM buffer
per view slot(max4, default2), producer storage group and consumer uniform group.
No per-frame buffer allocation, CPU clear or cross-frame validity reuse.

## Lifecycle Contract

Begin a frame with an opaque identity. After publishing immutable scene/view
inputs, prepare each view on its command encoder with matching view/source
tokens, producer pipeline and scene bind group. Identical preparation is reused
only inside that frame and encoder. A changed same-slot identity rejects.
Acquire requires the exact prepared encoder/view/source; unprepared, failed,
different-eye and previous-frame requests reject rather than reading stale data.

The producer binds scene group0, empty groups1/2 and storage group3, then dispatches
one workgroup. Caller encodes consumers afterward using the returned uniform
group. Caller must actually queue.submit before submitted(); the owner cannot
prove a queue submission or certify immutable bytes from token identities.
Discard requires abandoning encoders, never submitting them later.

Dispose requires a closed frame, invalidates new requests and waits for
queue.onSubmittedWorkDone before buffer destruction. A rejected fence does not
authorize early destruction. Allocation failure rolls back the new buffer.
This does not implement browser/native scene routing, asynchronous shader-bank
publication or feature toggles. Actual optical/full-frame/cost/native gates
remain open; no FPS improvement is claimed.

## Verification

Nine owner mock tests plus three existing split-source tests pass. Coordinator
review found sparse emptyGroups were not rejected by Array.map; fixed with
explicit index checks and tested before allocation. No unresolved source review
finding is claimed to prove optical integration.

Actual D3D12 child13660 completed0.547s/errors0. Synthetic producer/consumer
pipelines exercised two view slots across two frames, distinct GPU-written
vec4 values, stale-acquire rejection and unchanged16B output-tail canaries.
Disposal fenced the submitted commands. This validates actual storage/uniform
binding and ordering, not the atmospheric formulas, complete-frame appearance,
native runtime or speed. The archive retains decoded value receipts and executed
owner/tool source, not raw readback buffers or GPU timestamps.

Archive `docs/evidence/primary-sky-view-owner-gpu-20261116.zip`, SHA256
`e622b243613c5263fec88f207b84c729645ce422b853541c7e29055195c5a553`.
All worker/GPU handles terminal. Next attach this owner to a controlled actual
split-sky graph with current source contracts and same-view image/stale controls;
do not repeat this successful synthetic test as optical acceptance.

## Controlled Actual Direct Integration

The test route `sky-view-owner-cost` in `tools/direct-shadow-frame-gpu.mjs`
uses the current generated prepare shader, actual owner and original Direct
resource contracts. Only prepare gains the group3 uniform; unchanged local/
solar/compose sources reuse their existing pipeline layouts. The owner dispatch
runs before the tiled graph on the SAME encoder. GPU timestamps begin in the
producer pass and end after complete Direct, including the pass boundary.
Each measured frame prepares fresh view state, closes after actual queue.submit
and disposes after a fence. No main frontend/default activation.

First child6204 terminal1/130.436s: all56day images match, but a generic positive
energy assertion incorrectly rejects the opposite-Sun/no-light state. This run
also FAILS the existing cost budget at method1.5(10.682->12.943ms). Retain this
failure; a later setup correction does not erase or repin it.

Corrected child18976 terminal0/130.355s/errors0. The night state alone permits
zero energy, keeping finite/nonnegative/alpha1/full-image equality checks.
All64F16 images match original Direct exactly; the captured primary contains
only8sky pixels, all8change between opposite-Sun states. Thus this is a
surface-heavy fullDirect gate, NOT a sky-rich image/performance qualification.

| Method | Original ms | Owner split ms |
| --- | ---: | ---: |
| 0 | 8.913 | 8.651 |
| 0.5 | 23.953 | 21.463 |
| 1.5 | 11.403 | 11.305 |
| 2 | 7.733 | 7.668 |
| 2.5 | 3.572 | 3.473 |
| 3 | 3.572 | 3.473 |
| Headlamp off | 1.835 | 1.704 |

The second run passes +10%+0.15ms for all7day modes, but the earlier failure
means stable performance acceptance is still OPEN. Do not select the favorable
run, average across runs or repeat unchanged to obtain green. Prior isolated
sky-rich evidence also retained a night regression. Actual stale/omitted data
controls and a current sky-rich owner graph are remaining gates, along with
native/browser integration and normal-clock whole-game cost/startup.

Archive `docs/evidence/direct-sky-view-owner-cost-20261116.zip`, SHA256
`63cb5bf5a985ad51f3839d73cb850444c9c04da77b1cdf75ac0a4f1447e28665`.
It retains both runs, actual source/contracts/scene/primary/frame bytes and
u64timestamps; replay verifies64images and preserves the first failed gate.
All GPU owners terminal. No FPS, cold-cache startup or deployment claim.

## Current Sky-Rich And Semantic Controls

Changed fixture route `AIR_SKY_VIEW_OWNER_SKY_RICH=1` points the actual primary
camera upward, preserving source, real field and scene buffers. Actual G0
confirms61440/61440sky misses. The house/floor witness report is expected to
fail its own irrelevant geometry requirements; the route instead verifies
actual sky coverage, all finite/alpha1 output and opposite-Sun response.
No geometry/field miss is replaced or forced by the harness.

Child7444 completed130.150s/errors0. All16F16 frames match original Direct,
four alternating pairs in each of two opposite-Sun states. Producer-plus-whole
Direct timestamps: day3.932160->3.211264ms; opposite-Sun9.601024->8.781824ms.
These are controlled Direct improvements, not whole-frame/game/normal-clock
or broad startup acceptance, and do not erase the earlier surface-heavy failure.

The owner rejects acquire before preparation in both controls. Deliberately
bypassing that protection with the last night bind group changes all184320RGB
channels of the current day image, remaining finite. Bypassing with an unprepared
NaN uniform changes all184320channels to nonfinite values. Raw control images
are retained; this demonstrates real data dependency, not only token checks.

Archive `docs/evidence/direct-sky-view-owner-sky-rich-20261116.zip`, SHA256
`0ea1828784554e8ea285e074b73702bcb67066faa968cd9bd77e01f966fbb051`.
Replay recomputes16timestamps, all frame bytes, sky coverage and both controls.
Owner terminal. No unchanged rerun needed. Next actual frontend opt-in lifecycle
integration and ordinary full-frame cost; main/native/default remain unchanged.
