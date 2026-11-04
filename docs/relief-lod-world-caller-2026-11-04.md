# Owned LOD Caller: Prefix Value Gate Rejected

## Implementation

`rhi/webgpu-scene-buffers.js` optionally retains the exact private bytes used
for successful canonical v1 uploads, using reliefSourceCapture=true. Default
owners retain no source snapshot and do no new source copies. Captured bytes
are validated again and passed to writeBuffer, rather than writing a racing
caller buffer and retaining a different snapshot. Preparation is unpublished;
commit and rollback bind snapshots to fresh existing state epochs. Failure,
disposal, unsupported point/dual versions and unopted owners expose no capture.

`engine/terrain/relief-lod-world-caller.mjs` gets a defensive capture DIRECTLY
from the actual scene-buffer owner, not a caller-supplied packet. Its state must
match the actual world-frame data state and its SHA256 must match the owned
render view's canonicalPacketSha256. Source/slot/frame epochs are rechecked
after async hashing, before work and after the canonical callback.

`fine-relief-render-lod.mjs` now exposes maximumCanonicalErrorM from the owned
verified asset's GLOBAL residual plus blend rounding; L0 is exactly zero.
The caller subtracts this constant throughout excluded segments, not a sampled
cell's error which may fail to bound neighboring terrain. Selected-field
Lipschitz stays paired with that same selected field minus a fixed residual.

The caller composes owned ray/world engineering intervals, height allowance,
global residual, nonunit speed and inner-radius/competition/work caps. It uses
R+low for the radial-domain cap and rounds proposed parameter endpoints down.
Singleton intervals still validate the ray. Only the canonical callback can
return a root/miss, and results outside the remaining domain are rejected.
Unknown inputs, uncertainty and stagnation fall back rather than invent hits.

This is an experimental CPU caller and is NOT imported by the ordinary game.
gpuErrorCertified/rootAdmitted/runtimeAdmitted remain false. Point/v2/v3/v4
composition, GPU caller/default admission, images/FPS/native parity remain open.

## Independent Review

Laplace implemented capture +7focusedtests, then independently reviewed the
coordinator caller. Found two real defects: the inner-domain cap used a
narrower uncertainty than advancement, and singleton domains skipped input
validation. Both were fixed and regressed before acceptance. Coordinator also
required the private write source, not merely a retained pre-write snapshot;
worker added validation and racing-input tests. No paid Cursor retry occurred.

Focused final tests:17pass/0fail/0skip across capture, caller and render-LOD
tests. Actual source identity, byte mismatch, missing upstream errors, nonunit
directions, competing geometry, work caps, canonical near-root delegation,
republish invalidation and source changes inside fallback are covered.
Full suite:3159tests/3125pass/34skip/0fail,148991.2781ms; final tightened caller
checks and residual assertions separately rerun17pass/0skip,1076.6352ms.
No web build or native/GPU run was performed for this rejected value candidate.

## Actual Data Value Gate

Run `node tools/relief-lod-world-caller-fixture.mjs <NEW-absolute-output.json>`.
The fixture verifies pinned ETOPO parent/four actual Alpine tiles, then tests
levels0/1/5/10, heights10/50/200km and nine directions:108 domains. Source
capture uses the actual scene-buffer API with a mock GPU writer. This is NOT
GPU execution or an image/performance measurement. The fixture callback only
captures the requested fallback domain; its -1 is NOT an intersection oracle.

Tracked evidence: `docs/evidence/relief-lod-world-caller-20261104.json`.
63/108 prefixes advance, but **0/108 advances beyond the existing canonical
outer-shell exclusion** (0.1m relevance margin).95 stop on uncertainty and13
on parameter stagnation. LOD1/5/10 global residuals are approximately771m,
2615m and4903m respectively in this actual source.

Therefore the current global-allowance PREFIX method fails the necessary value
gate. It cannot save the existing march merely by producing a nonzero prefix:
the canonical solver already jumps to an outer bounding sphere farther away.
No GPU benchmark, visual claim, runtime promotion or public deployment is
justified for this unchanged composition. Do NOT repeat it with different
dates, capacities or fixtures and call that progress.

## Next Distinct Work

Actual rendering LOD must reduce work INSIDE the canonical shell, with bounded
spatial/source domains and explicit transition/refinement behavior, rather
than repeat this whole-field prefix wrapper. Its actual shader/packet contract,
canonical contact preservation, first-root/competition and image/cost gates are
still required. The engineering world-query profile remains useful diagnostic
infrastructure, not permission to enable an ineffective rendering method.

Public/ordinary LAN runtime remains faa980c0. Full project goal remains active.
