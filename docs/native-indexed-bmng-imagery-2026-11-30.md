# Native local indexed BMNG consumer (world layer, z7 metadata slice)

Date: 2026-11-30. Source-only milestone; no renderer wiring and no runtime GPU proof.

## Scope

- **World layer only**: admit metadata for one requested **z7** tile from an explicitly
  installed `tiles-lod` root on disk (`assets/world/imagery/nasa-bmng-august/tiles-lod`
  when using the pinned global pyramid).
- Verification mirrors `env/browser/indexed-imagery-pack.mjs` v3 manifest, level,
  column, and per-tile JPEG **metadata** (`file`, `bytes`, `sha256`), with
  64 KiB JSON and 2 MiB tile byte budgets and canonical relative paths (no `..`,
  no bulk directory scan, no download).
- Optional `load_verified_z7_tile_jpeg` performs a single bounded JPEG read after
  metadata resolution; still no gfx residency or planet renderer hooks in this batch.
- Pinned root identity (`manifest.json` bytes/SHA from the build export) is enforced on
  every `resolve_z7_tile_metadata` call regardless of `pack_rel`; install path only
  selects which on-disk tree to open. Labeled `#[cfg(test)]` fixtures opt out via an
  internal test seam; production entry always pins.
- `read_bounded` opens each path once and reads at most `limit + 1` bytes (no separate
  `metadata` probe plus unbounded `read`).

## Shared contracts

- Pins and budgets: `tools/helpers/indexed-bmng-imagery-contract.mjs` (sourced from
  `engine/world/bmng-pyramid-source.mjs` and `bmng-source.mjs`).
- Build export: `native/tools/export-indexed-bmng-contract.mjs` →
  `indexed-bmng-contract.rs` in `OUT_DIR`.
- Browser reference consumer: `env/browser/indexed-imagery-pack.mjs`.

## Implementation

- `native/src/world/indexed_bmng_imagery.rs` — `resolve_z7_tile_metadata`,
  `load_verified_z7_tile_jpeg`.
- Contract tests: `native/src/world/indexed_bmng_imagery.rs` (`#[cfg(test)]`, labeled
  temp fixtures) and `tests/native-indexed-bmng-imagery-contract.test.mjs`.

## Limits

- Single z7 tile admission per call; no LRU metadata cache, no z1–z6 tile IO, no
  Orbit/Lab integration.
- This worktree does **not** ship the full `tiles-lod` tree; optional installed-pack
  test skips when `manifest.json` is absent.
- Not browser parity for streaming residency or GPU planet imagery.