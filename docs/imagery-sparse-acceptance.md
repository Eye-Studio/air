# Imagery sparse acceptance — Moscow z12 prepared tile

## Deliverable (local, this worktree)

- Added verified Moscow WorldCover annual-v3 tile `imagery/12/4952/779`
  (`tiles/12/4952/779.png`) from
  `D:/AirEarthQA/alps-andes-moscow-annual-v3-qa/annual-v3`.
- Matching receipt is the new `preparation.json` tile entry (bytes/sha256/
  rgbaSha256/nodataPixels/lat/lon/zoom/key/file). Top metadata and all 14
  prior tile entries unchanged (byte-identical JSON objects vs QA pack
  originals). Catalog length is now 15.
- `recipe.json` **not** edited. It remains a cook recipe for Alps+Andes
  regions only and does **not** already represent independent prepared
  inventory; prepared inventory authority is `preparation.json`.

## Exact hashes (local)

| Field | Value |
| --- | --- |
| bytes | 473992 |
| sha256 | `1e026c98d78066d8c354ccadf4c2a9c410535ea482a62bda5ae73a933f6c9e97` |
| rgbaSha256 | `1297666b6bc3c939968ca994f5686e85a1483e01bcf4295de47c71eebaff7f5a` |
| nodataPixels | 0 |
| decode | 512×512 PNG CRC OK |

## Local checks run (not runtime)

- `validateDetailPreparation` + `prepareWorldcoverDetail` (cook denied): 15/15.
- `includeReleaseAsset('assets/world/imagery/esa-worldcover-2021/annual-v3/tiles/12/4952/779.png')` → true (enumerator follows embedded preparation tiles).
- Default `planPlanetDetail` / `createPlanetDetailPack().plan` at
  55.74462890625, 37.63916015625, height 3000 selects
  `imagery/12/4952/779` from embedded annual-v3 catalog; no QA env flag.
- Regression pins updated: `tests/worldcover-preparation.test.mjs` and
  `tests/geographic-docker-inputs.test.mjs` assert exact catalog length 15,
  Moscow entry digests above, prior `/not whole-world/` coverage claim, and
  the same `includeReleaseAsset` allowlist witness for the Moscow PNG.

## Unresolved runtime gates

- No browser/server/deploy/image/FPS/native acceptance in this job.
- Sidecar `tiles/12/4952/779.json` not written (out of allowed edit set);
  streaming world-data path may still need it separately.
- Node pin updates are not a visual/runtime proof.
