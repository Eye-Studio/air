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
  `load_verified_z7_tile_jpeg`, `admit_indexed_bmng_z7_window_atlas` (one manifest +
  `levels/7.json` read per call; only window columns/rows + four JPEGs verified; CPU
  1024² RGBA via shared `stitch_tile_rgba8_into_atlas`).
- `tools/helpers/indexed-bmng-imagery-contract.mjs` — `indexedBmngZ7WindowPlan(x0, y0)`
  mirrors `imageryWindowAt` tile order and `terrain_tile` ABI for tests.
- Contract tests: `native/src/world/indexed_bmng_imagery.rs` (`#[cfg(test)]`, labeled
  temp fixtures) and `tests/native-indexed-bmng-imagery-contract.test.mjs`.

## Limits

- Single z7 tile or one 2×2 window atlas per call; no LRU metadata cache, no z1–z6
  tile IO, no Orbit/Lab integration, no gfx residency.
- This worktree does **not** ship the full `tiles-lod` tree; optional installed-pack
  test skips when `manifest.json` is absent.
- Not browser parity for streaming residency or GPU planet imagery.

## QA adjacent z7 fixture (optional, explicit destination)

Two real **adjacent** z7 2×2 windows at 23°N / 0°E (west `imagery-window/7/127/47`,
east `imagery-window/7/128/47`) share column 128. Bounded fetch chain:

- Pinned root `manifest.json` (1735 B, SHA `6c8df016…` from `bmng-pyramid-source.mjs`)
- `levels/7.json`, `columns/7/{127,128,129}.json`, six JPEGs `7/{127..129}/{47,48}.jpg`
- Live-verified total **232 832 B** (≤ 512 KiB budget); verify all bytes before write

Contracts: `tools/helpers/indexed-bmng-qa-fixture-contract.mjs`,
`tools/helpers/indexed-bmng-qa-fixture-package.mjs` (reuses
`tools/helpers/public-bmng-pyramid-http.mjs`). Not installed in this worktree by default;
does not modify production assets or public deployment.

```text
node tools/prepare-indexed-bmng-qa-fixture.mjs <absolute-tiles-lod-destination>
```

Optional `[https://airengine.tech/]` site override. Tests:
`tests/indexed-bmng-qa-fixture-contract.test.mjs` (geometry/pins only, no network).

Rust QA opt-in (no runtime wiring): set `AIR_INDEXED_BMNG_QA_FIXTURE` to the
parent directory that contains the staged `tiles-lod` tree, then run the ignored
`qa_fixture_admits_west_and_east_windows_from_env` test in
`native/src/world/indexed_bmng_imagery.rs`.