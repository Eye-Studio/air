# Glass Floor Film Volume Reference

Standalone pure shared CPU conservative floor-film thickness reference for
already-authorized disjoint floor liquid samples. Not gameplay activation,
collision eligibility, spreading simulation, unmeasured film extents or
image/puddle acceptance.

## Entry Point

`engine/water/floor-film-volume.mjs::publishFloorFilmVolume({ samples, cellSizeM,
maxCells, floorY, priorPublication })` returns a frozen pure result:

- `ok: true` with a new immutable `publication`
- `ok: false` with `reason` and the unchanged `priorPublication` (or `null`)

Caller arrays and the prior publication are never mutated. Focused Node tests:
`tests/water-floor-film-volume.test.mjs`.

## Input Contract

Each sample must carry:

| Field | Rule |
| --- | --- |
| `id` | Explicit stable string or finite number; duplicates reject |
| `x`, `z` | Canonical f32 local floor coordinates inside ±4096 m |
| `volumeM3` | Finite SI volume in `[1e-18, 0.5]` |
| `owner` | Exactly `cap` or `coarse` (prior-owner provenance labels only) |

Missing owner rejects. Simultaneous cap/coarse ownership (dual flags, combined
owner tokens, or both owner kinds landing in one sparse cell) rejects as
`cap-coarse-double-count`. The `cap`/`coarse` labels record prior owner
provenance for accounting; they do not themselves prevent double-render.
Actual future publication must remove transferred samples atomically from old
geometry rather than assuming a label change alone retires prior cells.
Eligibility is not inferred from collision. The reference maps each
already-authorized sample onto the sparse floor cell that contains `(x,z)`
using the caller cell pitch only; it never invents film width, simulates
spreading or claims puddle imagery.

`samples` may be any Iterable. Consumption is bounded to `MAX_SAMPLES+1`
(8193 probes against the 8192 cap): overflow rejects as `sample-capacity`,
closes the iterator via `return` when available, and retains
`priorPublication`. A thrown iterator `next()` diagnoses as
`sample-iterator-error` without publishing a partial update.

`cellSizeM` is a positive canonical f32 pitch. `maxCells` bounds occupied sparse
cells only (0..1048576). Far-apart samples allocate only their occupied cells;
empty AABB interiors are never filled. Capacity exhaustion rejects without
truncation or silent clipping. Invalid metrics, coordinates, volumes, overflow
and non-canonical floats reject explicitly.

## Volume Accounting

Samples are sorted by stable id before accumulation. Per-cell `volumeM3` is the
deterministic sum of admitted sample volumes. Cell area is `cellSizeM²`.
Thickness is `volumeM3 / areaM2`. By construction, `areaM2 * thicknessM`
recovers each cell volume within a tight relative float guard, and the sum of
cell volumes equals `admittedVolumeM3`. Negative axes use floor division so
cells remain correctly addressed without positive-only assumptions.

## Publication

Accepted publications freeze `cellSizeM`, `floorY`, `maxCells`, `cellCount`,
`sampleCount`, `admittedVolumeM3`, `areaM2` and sorted `cells` records
(`ix`, `iz`, `owner`, `volumeM3`, `areaM2`, `thicknessM`, `sampleIds`).

## Checks And Open Gates

Focused Node suite covers single, merged, far-apart, missing owner, cap/coarse
double-count, negative axes, input order, cell-capacity, bounded iterable
overflow (generator next-count + close) and thrown-iterator diagnosis cases.
No GPU, browser, install, build or deploy was run for this reference. Existing
liquid model and current main remain untouched; runtime puddle/image/FPS and
gameplay activation stay open.
