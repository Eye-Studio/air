# Glass Floor Film GPU Publication (QA Handoff)

Isolated QA atomic GPU-owner handoff for **already-staged** sparse field/caps
plus a bounded floor-film thickness packet. Promotes one immutable
`field` / `caps` / `film` triple at a coherent revision (pose, scene, index
map), together with an authentic same-revision **32B joint** `renderStatus`
when the isolated film joint admits. Not puddle rendering, joint ABI change,
gameplay activation, or FPS.

Complements:

- Staging: [`glass-floor-film-render-mask.md`](glass-floor-film-render-mask.md)
- CPU ledger: [`glass-floor-film-transfer.md`](glass-floor-film-transfer.md)
- Thickness reference: [`glass-floor-film-volume.md`](glass-floor-film-volume.md)

## Entry Points

| Path | Role |
| --- | --- |
| `rhi/liquid-floor-film-publication-gpu.mjs` | Lease/stage/fence/status/commit owner |
| `rhi/liquid-sparse-surface-gpu.mjs` | Opt-in `floorFilmPublication` + isolated `filmJoint` + `handoffFloorFilmPublication` |
| `tools/glass-floor-film-gpu-probe.mjs` | Headless Dawn sparse/film/joint witness (no-transfer + partial-transfer + optional optic frame) |
| `tests/water-floor-film-publication.test.mjs` | Focused mock accept/reject/overlap/staleness/disposal + probe case pins |

Default sparse `reconstruct` is unchanged and still joint-commits without film
on the **ordinary** joint owner. No production host flag.

## Safe Contract

1. **One pending transaction.** A second `prepare` while leased rejects as
   `pending-transaction` and exposes no `commit`.
2. **Dedicated leased buffers.** Stage copies field/caps into owner-allocated
   candidates and uploads the thickness packet; sources are never published as
   accepted handles and must not alias each other or the live accepted triple.
3. **Fence then read.** After `queue.submit` of the stage copies, await
   `onSubmittedWorkDone`, map status readbacks, and require `status[0]==0` for
   field, cap/isolation, and film producers. Joint `renderStatus` (when present)
   must satisfy `status[0]==0`, `status[5]==revision`, `status[7]==1`.
4. **Atomic promote.** `commit()` swaps the immutable triple (+ optional leased
   render status) together. Any producer failure rejects with
   `producer-failed` / `render-status-mismatch`, retains the prior accepted
   triple, and exposes no `commit`.
5. **No CPU eligibility shortcut.** `cpuEligible:true` rejects as
   `cpu-eligibility-forbidden`.
6. **Identity proof.** Missing/invalid `revision` / `sceneId` / `pose` /
   `indices` / film-status identity lanes reports a reason and **exposes no
   commit API**. Unsupported missing proof is rejected, never authorized.
7. **Film status identity lanes only.** After the fence, film status words
   `[1]=count`, `[2]=revision`, `[3]=maskCount` must match the staged proof.
   Field/cap status ABIs do not publish those lanes; they are never invented.
8. **No caller-supplied renderStatus on handoff.** Handoff rejects
   `renderStatus` (and other identity) overrides. Only the privately branded
   same-revision filmJoint snapshot is admitted.

## Sparse Wiring (Isolated Film Joint)

`stageFloorFilmExclusions:true` + `floorFilmPublication:true` creates:

1. Coarse/cap film stage owner.
2. A **separate** `createJointLiquidPublicationGpu` owner (`filmJoint`) that
   never aliases ordinary reconstruct joint buffers.
3. The floor-film publication owner sized to filmJoint field/component bytes.

Before wiring, host verifies `filmStage.candidate.size === filmJoint.components.size
=== ISOLATED_COMPONENT_BYTES`, `field.byteLength === filmJoint.byteLength`, and
`filmJoint.status.size >= 32`. Size mismatch throws and leaves defaults unused.

With publication enabled, `stageFloorFilmCoarseCap` in one encoder:

1. topology → isolation → film mask/tags → masked field → film caps
2. `filmJoint.encode` validate + publish on masked field/caps +
   `field.status` / `isolation.status`
3. copy joint-approved field/caps + **32B** `filmJoint.status` plus producer
   status buffers into privately branded snapshots **before** `queue.submit`

Later default `reconstruct` may overwrite ordinary joint / live producers
without corrupting those snapshots.

`handoffFloorFilmPublication(staged, { publication|filmPacket })` accepts only
that branded same-owner receipt: authenticated film packet + mask identity +
this exact joint frame with correct statuses. Stale/replayed/foreign receipts
and caller identity/`renderStatus` overrides reject. Old accepted triple is
retained on any prepare failure.

### Cap-count / post-mask admission status

Ordinary reconstruct still feeds `isolation.status` into joint
(`jcs[3] === caps.header.z` in `liquid-joint-publication.wgsl`). Opt-in film
staging does **not** reuse that lane for masked caps.

`finalizeComponentCapsWithFilm` writes a dedicated fail-closed
`capAdmissionStatus` derived from authenticated isolation + exact mask bits:

| Word | Meaning |
| --- | --- |
| 0 | fail flag |
| 1 | particle `count` (seeded; preserved) |
| 2 | film `revision` (seeded; preserved) |
| 3 | `eligible` retained caps (isolated **and** not filmed) |

Host seeds `[0,count,revision,0]` before prepare. Finalize validates the
isolated count, removed/retained partition (`removed + eligible == isolation[3]`),
cap header compatibility (`header.z == eligible`), and stale late identity
mismatches; on success it stores only `admission[3]=eligible` and does **not**
modify original isolation status. `filmJoint.encode` consumes
`componentStatus: admissionStatus` (same encoder). Handoff producer
`capStatus` is that ledger. Default non-film cap/joint ABI is unchanged.

## Checks And Open Gates

Focused Node mock suite covers accept, producer reject, status-identity mismatch,
overlap, staleness, aliasing, CPU-eligibility forbid, missing-identity (no
commit), stage A/B separately observable joint snapshot contents after live
overwrite, caller-override/replay/foreign/renderStatus reject, fence failure,
disposal, isolated filmJoint ≠ ordinary joint, unchanged default reconstruct,
and post-mask admission mixed/none/all/malformed/stale/source-default pins.
Optional AIR_WGSL_VALIDATOR Naga assembly for mass-cap+film module may run when
present.

Headless Dawn probe (`tools/glass-floor-film-gpu-probe.mjs`) on exact
`daefedb6c42669448fec7e58c2e1820cdbee1f11`: one owned Dawn lifetime, real staged
sparse/film/joint WGSL paths, deterministic floor-near particles, CPU ledger
disjoint authorized transfer, GPU readback of no-transfer and partial-transfer
joint status + accepted field/caps/film, optional one offscreen Glass QA optic
frame when the branded snapshot admits. Film status seeds only documented
count/revision/maskCount request identity (never forged joint success). Output
dir `D:/Air-QA-Temp-20261120/film-first-frame-real-gpu`. Opt-in test gate:
`AIR_FLOOR_FILM_GPU=1`. Not pour/visual acceptance/FPS/browser/native.

Still open:

1. Atomic GPU retirement of transferred coarse/cap sample IDs in the same path
   (see transfer doc).
2. Dielectric puddle consumer, native parity, and ordinary FPS acceptance.
3. Fresh GPU execution receipt under the coordinator: this worker's Shell tool
   refused with exact reason `Permission denied: Command blocked by permissions
   configuration` (subsequent approval retry `Rejected:`). No GPU dispatch was
   performed here; no automatic reroute/retry. Coordinator may run
   `node tools/glass-floor-film-gpu-probe.mjs <webgpu/index.js> D:/Air-QA-Temp-20261120/film-first-frame-real-gpu`.
