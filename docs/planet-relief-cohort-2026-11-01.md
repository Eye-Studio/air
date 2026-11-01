# Atomic Planet Relief And Mesh Resources

## Implementation

`rhi/webgpu-scene-buffers.js` extends the existing `prepareGlobalRelief` with
optional `{planetMeshScene, viewSlots}`. Ordinary calls retain their existing
behavior. Compound preparation owns independent relief and aggregate buffers;
neither live pointer changes during preparation. Commit first enqueues the latest
local-terrain prefix copy, then publishes relief, point-frame templates, geometry
and validity synchronously. Rollback restores the exact previous pointers and
validity, preserving any latest local-terrain edits from the candidate.

Compound disposal fences actual submitted work before destroying either retired
resource. The mutual-exclusion lock remains held until retirement succeeds;
failed fences can be retried through the same transaction. Renderer shutdown
drains compound retirement. Allocation/upload failures clean candidates without
changing the live source. Common aggregate allocation is reused by mesh-only
and compound transactions; the source packet ABI and WGSL are unchanged.

`rhi/webgpu.js` exposes `preparePlanetReliefScene(packet, scene, {signal})` for
the full aggregate source capability. It prepares all three per-view bind groups,
checks idle/abort/stale publication, restores qualification/groups on failure,
and marks temporal history publication. Previously pending geometry retirement
is drained before allocation, with guards rechecked after the await. A failed
bind-group creation keeps its cleanup transaction reachable if its fence fails,
so subsequent preparation can retry rather than losing the low-level mutex.

This API does NOT yet have a game caller. It is not an exclusive pipeline bank,
an accepted-source CPU scheduler, native owner, or a public performance fix.

## Actual GPU Evidence

The changed compound GPU page uses actual scene buffers and the shared geometry
resource, not a toy replacement. Eight mapped captures read the source header,
local terrain prefix and all THREE view headers. Preparation leaves both old
pointers live; commit pairs source height10 with geometry generation2; rollback
restores source0/generation1 and the latest edited prefix23.25; final commit
publishes source30/generation3. Post-retirement and cancellation captures still
read the correct live buffers. Eight readbacks and the device are destroyed,
errors `[]`, final status PASS. This is buffer ownership/readback evidence, not
shader dispatch, terrain field approximation, full scene image or FPS.

First GPU attempt FAILED because the QA page omitted `diagnosticCopySource`;
the source buffer correctly rejected readback without COPY_SRC. Raw failure and
exact failed fixture are preserved. The successor enables the existing
diagnostic flag only in QA; ordinary production usages are unchanged.

## Final Point-Frame Follow-up

Inspection then found that the existing relief mutex also blocked rebasing the
active point source during compound preparation. Compound candidates have
independent frame arrays, so the final change permits writes to the currently
published point-frame owner only. Commit switches frame ownership; rollback
restores the latest old templates. Ordinary noncompound transactions retain
their previous exclusion contract. This branch is covered by a new real-owner
test using two geographic point fields, plus existing dual-point validation.

The saved GPU fixture and production bundle PRECEDE this final point-frame
follow-up. They must not be described as full runtime validation of that branch.
GPU fixture source hashes authenticate exactly what ran. No unchanged GPU query
or old Solar compilation was repeated to conceal this scope distinction.

## Checks And Limits

Codex Maxwell added six low-owner tests (19/19 at that point); coordinator
reviewed and added the RHI contracts and point-frame regression. Final affected
owner/point/RHI tests: 33/33 PASS. Full suite before the final point-frame branch:
3346 tests, 3314 PASS, 32 skipped, zero failures, 89.05 seconds. Production build
before that branch PASS120.3s, assembly PASS. Bundle provenance is66d6a2a3 plus
local changes, not a clean release. No native application run.

The first new RHI test assertion incorrectly used cross-realm `instanceof
Error`; fixing it exposed a second test-only decrement bug that retriggered its
injected fence failure below zero. Both harness mistakes were corrected; the
final focused gate passes. These were not renderer defect claims.

Evidence: `docs/evidence/planet-relief-cohort-2026-11-01/` contains raw reports,
both immutable staged fixtures, screenshot and terminal test/build logs.

Next: connect candidate CPU field+packet to asynchronous mesh cooking BEFORE
this compound transaction publishes, transfer accepted-source identity to LOD
residency, then use the exclusive source without a mandatory expensive canonical
startup bank. Camera candidate metadata and actor/Jolt publication both matter.
All-view/optional-pipeline admission, source approximation, moving HDR, whole-GPU
cost, native parity and public promotion remain open. Prior full Solar5613.7ms
still FAILS the unchanged5000ms candidate cost gate. Do not rerun old gates.
