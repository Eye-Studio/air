# Glass Floor Film GPU Publication (QA Handoff)

Isolated QA atomic GPU-owner handoff for **already-staged** sparse field/caps
plus a bounded floor-film thickness packet. Promotes one immutable
`field` / `caps` / `film` triple at a coherent revision (pose, scene, index
map). Not puddle rendering, joint ABI change, gameplay activation, or FPS.

Complements:

- Staging: [`glass-floor-film-render-mask.md`](glass-floor-film-render-mask.md)
- CPU ledger: [`glass-floor-film-transfer.md`](glass-floor-film-transfer.md)
- Thickness reference: [`glass-floor-film-volume.md`](glass-floor-film-volume.md)

## Entry Points

| Path | Role |
| --- | --- |
| `rhi/liquid-floor-film-publication-gpu.mjs` | Lease/stage/fence/status/commit owner |
| `rhi/liquid-sparse-surface-gpu.mjs` | Opt-in `floorFilmPublication` + `handoffFloorFilmPublication` |
| `tests/water-floor-film-publication.test.mjs` | Focused mock accept/reject/overlap/staleness/disposal |

Default sparse `reconstruct` is unchanged and still joint-commits without film.
Production shader/global ABI and render defaults are untouched.

## Safe Contract

1. **One pending transaction.** A second `prepare` while leased rejects as
   `pending-transaction` and exposes no `commit`.
2. **Dedicated leased buffers.** Stage copies field/caps into owner-allocated
   candidates and uploads the thickness packet; sources are never published as
   accepted handles and must not alias each other or the live accepted triple.
3. **Fence then read.** After `queue.submit` of the stage copies, await
   `onSubmittedWorkDone`, map status readbacks, and require `status[0]==0` for
   field, cap/isolation, and film producers.
4. **Atomic promote.** `commit()` swaps the immutable triple together. Any
   producer failure rejects with `producer-failed`, retains the prior accepted
   triple, and exposes no `commit`.
5. **No CPU eligibility shortcut.** `cpuEligible:true` rejects as
   `cpu-eligibility-forbidden`.
6. **Identity proof.** Missing/invalid `revision` / `sceneId` / `pose` /
   `indices` / film-status identity lanes reports a reason and **exposes no
   commit API**. Unsupported missing proof is rejected, never authorized.
7. **Film status identity lanes only.** After the fence, film status words
   `[1]=count`, `[2]=revision`, `[3]=maskCount` must match the staged proof.
   Field/cap status ABIs do not publish those lanes; they are never invented.

## Sparse Wiring

`stageFloorFilmExclusions:true` + `floorFilmPublication:true` creates the
publication owner. `stageFloorFilmCoarseCap` may carry `sceneId`/`pose` with the
film revision. With publication enabled, the stage encoder also copies field,
caps, and status buffers into privately branded same-owner snapshot buffers
**before** `queue.submit`, then a tested producer lock releases. Later default
`reconstruct` may overwrite live producers without corrupting those snapshots.

`handoffFloorFilmPublication(staged, { publication|filmPacket })` accepts only
that privately branded same-owner snapshot receipt: no caller identity override,
stale/replayed receipts reject, and foreign/unbranded handles reject. It may
await staged completion for fence/error propagation, but prepare reads the
immutable snapshots rather than live reusable producers.

## Checks And Open Gates

Focused Node mock suite covers accept, producer reject, status-identity mismatch,
overlap, staleness, aliasing, CPU-eligibility forbid, missing-identity (no
commit), stage A/B separately observable snapshot contents after live overwrite,
caller-override/replay/foreign reject, fence failure, disposal, and unchanged
default reconstruct. No runtime GPU, browser, Naga, install, build, deploy, or
FPS measurement was executed.

Still open:

1. Actual WebGPU fence/status/image witnesses for the triple handoff.
2. Atomic GPU retirement of transferred coarse/cap sample IDs in the same path
   (see transfer doc).
3. Dielectric puddle consumer, native parity, and ordinary FPS acceptance.
