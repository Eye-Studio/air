# Adaptive terrain in the full Rocket RHI

Status: isolated QA integration NOT admitted; ordinary runtime unchanged.
Miscentred full-frame trial completed, corrected actual-view preparation fails
its unchanged budget. Neither is a game FPS fix.

`tools/helpers/adaptive-relief-rhi-patch.mjs` derives the adaptive surface from
the actual fixture's composed-v4 packet and F32 frame words: camera4..6,
body center56..58, camera height59, radius89. Its finite source-frame samples
must pass the existing adaptive error gate. The tile centre now derives from
the actual local view target in the packed virtual-body frame, not the source
packet's descriptor centre. A brute central-ray hit is required before upload.
The original F64 render origin is
added to the prepared local anchor only after preparation. Axis columns and
ERP UVs come directly from the adaptive tile; no floating height plane or
base-only substitute is introduced.

The existing `createTerrainPrimaryLayer` uploads through the actual RHI
`uploadPrimaryMesh` route and uses the ordinary per-view large-world transform.
There is no second terrain renderer. Shared planetary ray-plane depth is
explicitly enabled. Canonical scalar terrain remains active for primary and
secondary queries: this trial does not authorize removing it inside/outside a
finite local tile and cannot establish an acceleration claim by itself.

## Admission and verification

`AIR_TERRAIN_ADAPTIVE_RHI=1` requires `AIR_TERRAIN_PRIMARY_RHI=1`,
`AIR_TERRAIN_RAY_PLANE=1`, `AIR_ROCKET_CAMERA_RESIDENCY=1` and scalar authority
retained (`AIR_TERRAIN_PRIMARY_AUTHORITY` not1). Default path is unchanged.
The existing UI-lighting/near-ground diagnostic has its own incompatible
admission contract; no guard was relaxed to combine it with this experiment.
Two attempted combinations terminated before GPU execution. A third preflight
rejected local HTTPS because the spawned Node child did not inherit the CLI's
system-CA flag. TLS validation remained enabled. The subsequent run uses
`NODE_USE_SYSTEM_CA=1` so the child uses the existing Windows trust store.

Adapter tests cover a constant composed-v4 surface, original imagery UVs and
F64 origin translation at1e12m; a view-centred real packet rejects under the
same preparation budget.21focused full-capture-replay/adapter/layer/QA/frame/
manual tests pass. Green replay tests preserve the candidate's non-admission.

Preparation here executes before rendering in the headless QA process; it is
not yet the browser-worker-to-RHI publication path and does not remove
host-side preparation cost. The separate paired publication owner's tests and
GPU result do not automatically qualify this existing RHI upload route.

## Terminal result and correction

Session41128 is terminal: child7724 exit0 after299239.65ms, no timeout/kill error.
The actual RTX3060Ti/D3D12 full RHI produced final images, no GPU errors and
28steady samples: median8.978432ms/p9510.092544ms GPU, median1.1032ms CPU submit.
The whole-process299s includes compilation/preparation, not frame time.
Images were inspected. The local patch was centred about3km from the pad view,
because the first adapter used the actor packet's geographic centre. Thus the
draw-call/timing success does NOT qualify visible terrain or prove acceleration.
The archived generic report's scope text still says v3; the actual packet and
adaptive metadata are v4, independently checked in evidence tests.

The corrected source selects the actual view target and checks its central ray.
CPU-only replay of the exact full-RHI packet/view now returns budget-exhausted
under the original32768triangle/250000sample caps, before a GPU can compile.
No larger budget, reduced precision or unchanged GPU rerun was used. The next
algorithmic step is bounded spatial tiling/LOD of the visible region; do not
revive packet-centred patches merely because their preparation passes.

Archive `docs/evidence/adaptive-terrain-full-rhi-20261115.zip`, SHA256
`b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5`, retains
owner/logs, source provenance, original packet/fixture/settings, primary metadata,
final raw RGBA/PNG/timings and corrected-target CPU rejection. The first adapter's
exact source was not separately retained; its executed centre is recorded in
metadata. This is not an exact source replay certificate for that old adapter.
Tests recompute timing summaries/image hashes and rerun the corrected rejection.

Independent Codex reviewer found no coordinate/UV/wiring defect in the initial
scoped source review, but that did not catch selection of a non-view-centred
patch. The subsequent target/coverage correction is locally tested, not
independently re-reviewed. Reviewer closed; no worker or GPU process remains.
No root dist,4173 server, production deployment or user Chrome tab changed.
