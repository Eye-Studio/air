# Glass Floor Film Transfer Ledger

Standalone pure shared CPU QA transfer ledger for same-revision optical owners
(`coarse` / `cap` / `film`). One immutable commit moves explicitly eligible owned
sample IDs and their exact volumes into film, then partitions the coarse/cap
remainder. Reuses `publishFloorFilmVolume` for the film partition only. Not
gameplay activation, collision eligibility inference, solver mutation, GPU packet
mutation or puddle/image acceptance.

## Entry Point

`engine/water/floor-film-transfer.mjs::commitFloorFilmTransfer({ revision,
sceneId, pose, cellSizeM, maxCells, floorY, coarse, cap, film,
eligibleTransfers, priorLedger })` returns a frozen pure result:

- `ok: true` with a new immutable `ledger`
- `ok: false` with `reason` and the unchanged `priorLedger` (or `null`)

Caller structures and the prior ledger are never mutated. Focused Node tests:
`tests/water-floor-film-transfer.test.mjs`.

## Same-Revision Owner Frames

`coarse`, `cap` and (when present) `film` are optical owner frames. Each must
carry the commit `revision`, the same `sceneId` and the same local f32 `pose`
`{x,y,z,qx,qy,qz,qw}`. Mismatched revision diagnoses `stale-revision`; mismatched
scene/pose diagnose `scene-mismatch` / `pose-mismatch`. When a `priorLedger`
exists, the commit revision/scene/pose must match that ledger exactly.

## Explicit Eligibility Only

`eligibleTransfers` is an Iterable of `{ id, from: 'coarse'|'cap' }`. Eligibility
is never inferred from collision, thickness, occupancy or proximity. Missing IDs
reject as `missing-transfer-id`. IDs present only under a different owner reject
as `fabricated-transfer-id`. Duplicate transfer IDs reject as
`duplicate-transfer-id`. Capacity overflow / thrown iterators reject as
`transfer-capacity` / `transfer-iterator-error` and retain the prior ledger.

Exact sample `volumeM3` moves with each admitted ID. The commit does not rescale,
invent or drop volume.

## Atomic Partition And Film Republish

On success the ledger freezes:

- `coarse` / `cap` remainder partitions (sorted samples + volumes)
- `film` samples (prior film ∪ transferred) with per-sample provenance retained
  and `publication` from `publishFloorFilmVolume` (uniform volume-API owner
  label so mixed prior provenance may share a film cell)
- `transferred` ids/records/volume
- `totalVolumeM3` conserved across all three optical owners

Any sample, metric, capacity, iterator or film-publish failure returns the prior
full ledger object unchanged. If the prior ledger already holds film state, the
caller must supply the current `film` frame; omitting it rejects as
`missing-film-state` rather than silently clearing film.

## Joint Publication Architecture (Reference)

Follow the same trusted-producer / all-or-nothing contract as joint liquid
publication (`rhi/liquid-joint-publication-gpu.mjs`,
`shaders/compute/liquid-joint-publication.wgsl`): accepted optical outputs change
only when every required producer for that revision passes; on error the whole
prior accepted set remains intact. This CPU ledger is the QA accounting commit
only. It does not itself retire GPU geometry.

## Necessary GPU Removal / Staging Gate (Open)

A future runtime gate must, for the same revision and scene/pose:

1. Stage the CPU ledger commit (this module) without mutating live GPU packets.
2. Atomically remove transferred sample IDs from prior coarse/cap GPU geometry
   in the same admission/encoder path that publishes the new film payload.
3. Accept the new coarse/cap/film GPU set only when removal + film publish both
   pass certificate checks; otherwise retain the prior full GPU object.
4. Never treat a CPU label change alone as retirement (avoids double-render).

Until that gate exists, runtime puddle/image/FPS and gameplay activation stay
open. This reference does not change the solver or claim activation.

## Checks And Open Gates

Focused Node suite covers conservation across coarse/cap/film, merge into
existing film, stale revision, scene/pose mismatch, missing/duplicate/fabricated
IDs, missing film state, capacity/iterator rejects and atomic prior retention.
No GPU, browser, install, build or deploy was run for this ledger.
