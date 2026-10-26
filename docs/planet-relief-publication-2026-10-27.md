# Shared Planetary Relief Generations

## Implementation

`engine/terrain/relief-residency.mjs` owns source generations, one in-flight
builder, one latest pending request and one prepared snapshot. Loader and mesh
ports are injected; there is no network, GPU API or Jolt dependency in this
module. A snapshot contains a relief payload, actor-covering local mesh and
replacement regional stream. Superseded completions are discarded even when
IO ignores abort. Failed IO requires an explicit retry or a different window.

`env/browser/global-relief.mjs` composes the verified eight-tile loader with
the existing geographic mesh factory and regional stream. The coarse overview
is retained independently; a new fine window never wraps an old fine field as
its parent. Every builder captures one immutable relief sampler.

`env/browser/app.js` connects this owner for Earth with
`globalRelief=1&fineRelief=1`. Geographic interest follows the actual player,
not a floating camera patch. The pre-physics safepoint checks live actor
coverage and pending Jolt rebase, stages both adapters, commits physics/GPU,
then changes the host payload, patch and regional stream together. The old
stream is retired only after successful publication. On failure both adapters
and the host snapshot are restored. Failed restoration throws a fatal error,
not a silently inconsistent next physics step. Retry/HUD and menu disposal
are wired to the owner.

`rhi/webgpu-scene-buffers.js` adds a bounded exclusive prepared-buffer
transaction. Validation precedes allocation/write. Staging never overwrites
live storage. Commit selects the new buffer; rollback restores the old handle;
disposal retires only the losing buffer. `rhi/webgpu.js` stages bind groups for
every view and swaps them with that same transaction. The pipeline owner accepts
an explicit candidate relief binding. No shader, binding number, per-frame copy
or render pass was added. Native's existing shader ABI is unchanged.

## Reproduction And Evidence

```
node --test tests/global-relief-transaction.test.mjs tests/relief-residency.test.mjs tests/fine-relief-publication.test.mjs
```

The real Jolt WASM test uses actual permanent ETOPO60s tiles at
46.5N/12.4999E <-> 12.5001E, three source-generation changes, translated body
center `(1e12,0,-1e12)`, and120 contact steps after each switch. Each contact
clearance stays within8mm; no pending transaction remains. GPU commit in this
Node host test is a controlled adapter, NOT real WebGPU.

`tests/global-relief-gpu.html?fine=alps&transaction=1` and `fine=date` use actual
WebGPU, real scene-buffer ownership and the shared planetary WGSL. Both passed
40 source sites, a mandatory changed-sample control, stageA/commitB/rollbackA/
retireA, and reverse disable checks with zero captured GPU errors. Maximum
CPU/GPU height differences: Alps0.026275m; dateline0.013917m. These are numerical
agreement, not source survey accuracy. Readbacks are in
`docs/evidence/relief-publication-2026-10-27/gpu-{alps,date}.txt`.
After `npm run build`, use `node tools/stage-relief-qa.mjs` to overlay the exact
QA sources and the twelve requested permanent tiles into dist on the existing
HTTPS server. This does not distribute the whole pack or start another server.

Host tests separately cover all-view bind-group restoration, invalid uploads,
write/binding/commit/host failures, stale completion, actor escape, pending
rebase, explicit retry and menu teardown. They do not replace a rendered
ordinary-scene traversal or frame-time measurement.

## Open Acceptance

This remains opt-in, not completed whole-planet detail. The full permanent pack
is NOT yet distributed to production. Fine source spacing is60arcseconds
(about1.8km at the equator), not city/close-up terrain. Fine poles still use the
real coarse parent. One fine window follows the player; an independently
distant free camera needs additional bounded residency without dropping actor
support. Detailed imagery coverage/LOD, native source consumers, ordinary
cross-window image/FPS acceptance and all original goal gates remain open.

## Ordinary Browser And Review

The existing local Chrome tab loaded the actual game at
`?scene=earth&globalRelief=1&fineRelief=1&spawnLat=46.5&spawnLon=12.49999`.
Boot HUD initially showed `relief=37/8`; after the first live simulation period
the player had drifted across the boundary on the slope, with patch anchor
46.49995N/12.50006E and `relief=38/8`, collider still
`jolt-geographic-terrain-mesh`, waits0, moving-source status active. No script
teleport or hidden-state browser evaluation was used. The observed console
error list was empty. Screenshot/state are in the evidence directory.

This was a NIGHT view with reflections still compiling and background1FPS.
It proves ordinary host activation/switching, NOT a daylight terrain seam,
complete lighting, photograph coverage or foreground performance acceptance.
The new photo window timed out; the prior/global surface was retained.
Cold core compilation was still observed at29.6s; this change does not fix that.
Ordinary menu exit completed; afterward the same tab was left at the local
GROUND menu without a running scene. Canonical skills were refreshed into the
personal Air skill copies with `tools/install-project-skills.ps1 -Update`.

Full current-worktree suite:1624 passed,15 skipped,1639 total,15.97s.
Assembly passed; build3.8s, app.6dd65011a2.js. Build metadata precedes the
source checkpoint and includes the dirty solar candidate described below.
No extra native/Naga execution was needed for this JavaScript ownership change;
the real WebGPU field kernel is unchanged, as confirmed by its recorded SHA.

Cursor review job `relief-publication-review-20261027-v1-78c50b9c` was actually
launched against source checkpoint5547a647 and timed out after181.138s, exit1,
with no report or edits. No paid retry was made. It is NOT independent review
acceptance. Coordinator failure-injection/GPU/Jolt checks are the evidence.

Current local browser build also contains the separately uncommitted solar
energy candidate. Do not promote its image or build metadata as a clean
release qualification for this commit. The existing native window/server are
preserved; no native restart or extra server was needed.
