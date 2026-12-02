# Native local indexed BMNG consumer (world layer, z7 metadata slice)

Date: 2026-11-30 (residency wiring 2026-11-30; GPU HDR readback gate `0b8fb5ab7`,
2026-12-01). Source + bounded native Planet residency; opt-in ignored GPU HDR gate
documented below — not executed in the 2026-12-01 docs batch.

Later on 2026-12-01, the verified 11-file chain (232,832 bytes) passed the CPU
adjacent-window seam test. At `40f26b5b7`, the indexed atlas and fixed spawn
quartet both passed HDR readback on RTX 3060 Ti / Vulkan: inside RGB L1 delta
0.057128906, outside delta 0. The terrain upload uses an sRGB mipmap pipeline;
material mipmaps retain the linear pipeline. These were headless one-pixel
comparisons, not interactive scene or FPS acceptance.
The indexed witness subsequently reproduced the same deltas through
`NativeIndexedBmngImageryResidencyHost`: camera-driven window selection,
background admission, and frame-boundary GPU publication.
Moving the test camera from 0 to 1.6 degrees east also verified the west atlas
retires to the coarse parent before the east atlas publishes. The east-window
HDR delta was 0.025024414 on the same adapter.
The windowed Windows Planet smoke then reproduced a renderer-only rebind bug:
clearing the host's already-adopted mipmap pass left the atlas decoded but not
published. Preserving the pass while the matching warmup is ready restored
publication of `imagery-window/7/127/47` on RTX 3060 Ti / Vulkan. The log reported
0.629 ms CPU upload/submit and a subsequent 120-sample GPU profile at 640x400;
this is not GPU completion latency or isolated FPS (Orbit was also running).

## Scope

- **World layer only**: admit metadata for one requested **z7** tile from an explicitly
  installed `tiles-lod` root on disk (`assets/world/imagery/nasa-bmng-august/tiles-lod`
  when using the pinned global pyramid).
- Verification mirrors `env/browser/indexed-imagery-pack.mjs` v3 manifest, level,
  column, and per-tile JPEG **metadata** (`file`, `bytes`, `sha256`), with
  64 KiB JSON and 2 MiB tile byte budgets and canonical relative paths (no `..`,
  no bulk directory scan, no download).
- Optional `load_verified_z7_tile_jpeg` performs a single bounded JPEG read after
  metadata resolution.
- Native Planet/Orbit camera residency reuses the spawn GPU publish ABI (`terrain_tile` +
  1024² RGBA mips) with no WGSL change. **Enablement precedence** (no new settings):
  1. `AIR_NATIVE_INDEXED_BMNG_IMAGERY=0` — always off (overrides auto and data root).
  2. `AIR_NATIVE_INDEXED_BMNG_IMAGERY=1` — on for Earth/Rocket/Orbit when loaded.
  3. Absolute `AIR_NATIVE_BMNG_DATA_ROOT` when the flag is unset — same as (2) for BMNG I/O only.
  4. Otherwise **auto** on first Earth/Orbit `load_scene`: one manifest-only probe under the
     resolved resource root at `INDEXED_BMNG_PACK_ROOT_REL` (pinned bytes/SHA, ≤64 KiB read;
     no JPEG decode, no per-frame probe, no retry if missing/invalid). Lab and other scenes
     never probe. Missing pack keeps coarse parent overview and does not request spawn warmup
     imagery compile. Separate from `AIR_NATIVE_EARTH_SATELLITE_IMAGERY`.
- Pinned root identity (`manifest.json` bytes/SHA from the build export) is enforced on
  every `resolve_z7_tile_metadata` call regardless of `pack_rel`; install path only
  selects which on-disk tree to open. Labeled `#[cfg(test)]` fixtures opt out via an
  internal test seam; production entry always pins.
- `read_bounded` opens each path once and reads at most `limit + 1` bytes (no separate
  `metadata` probe plus unbounded `read`).

## Shared contracts

The CPU atlas loader now accepts pinned levels z1-z7, using each level's
index and dimensions. The z7 entry remains a compatibility wrapper.
`indexed_bmng_pyramid_admits_real_z6` passed against eight pinned public
files (172,198 bytes), while the all-level grid/pole test and original z7
seam check also passed. The native host now requests z1-z7 by projected
surface footprint, with 10% hysteresis around level boundaries. At the same
location, a new level replaces the verified atlas only at a frame boundary;
the CPU residency test exercises z6 -> z7 -> z6 without a coarse publication.
Both z7 -> overview -> z7 and z7 -> z6 -> z7 have Vulkan and DX12 readback
coverage on RTX 3060 Ti. The adjacent-level test uses the real pinned Greenwich
fixture for both levels and `AIR_INDEXED_BMNG_GPU_LEVEL_TRANSITION=1`; pending
frames match the prior HDR readback exactly. Interactive descent is still pending.

Dateline CPU witness: eight pinned public assets (116,863 bytes), columns
255/0 and rows 47/48. Set `AIR_INDEXED_BMNG_DATELINE_FIXTURE` to the explicit
fixture project root and run the ignored
`indexed_bmng_dateline_atlas_matches_real_jpeg_quadrants` Rust test. It passed
against all four real JPEGs, comparing decoded RGBA row-for-row with the
production atlas; both +179.9 and -179.9 select the same window. This is
not a date-line GPU image test.

The same fixture can include four additional verified JPEGs at z7 columns
255/0, rows 16/17. With `AIR_INDEXED_BMNG_DATELINE_FIXTURE` selecting this
root, the ignored native GPU readback uses 66 N and explicit daylight.
RTX 3060 Ti / DX12 passed in 13.34 s: HDR deltas 0.035079956 at +179.9
and 0.029281616 at -179.9, zero outside coverage, and no new admission
across the seam. The 23 N fixture is suitable for CPU placement only:
all four of its JPEGs decode to a uniform ocean color.

Vulkan on the same RTX 3060 Ti and test binary also passed: HDR deltas
0.032699585 and 0.024017334 at +179.9/-179.9, zero outside, with one resident
atlas across the seam. A second run with the adjacent z7 fixture retained
the previous west/overview/east behavior (west/east deltas 0.057128906 and
0.025024414, zero outside). The optional Vulkan SDK validation layer was
absent; neither run is a windowed FPS measurement.

Projected-detail GPU gate on Vulkan (same external dateline root): an
injected 20 km/pixel footprint started no tile worker. At 100 m/pixel
the atlas published. Returning to 20 km/pixel restored byte-equivalent
parent HDR at the test pixel, and 100 m/pixel reentry restored the same
detail delta. One headless test passed in 5.45 s. This verifies the actual
host threshold and frame-boundary GPU transition, not the live camera
footprint calculation or presented FPS.

An absolute `AIR_NATIVE_BMNG_DATA_ROOT` opts in to indexed BMNG when
`AIR_NATIVE_INDEXED_BMNG_IMAGERY` is unset (explicit `0` still disables). The
native residency host reads `AIR_NATIVE_BMNG_DATA_ROOT` at renderer creation.
When set to an absolute directory, only indexed BMNG reads use that directory,
with the same `assets/world/imagery/nasa-bmng-august/tiles-lod` relative layout
and pinned hashes. Other scene assets still use the ordinary resource root.
Invalid relative overrides log a warning and use the default root. With no env
flags, Earth/Orbit auto-admit uses the resolved resource root + default pack rel
via `probe_installed_indexed_bmng_pack` once per process at scene mount.
No tiles are downloaded, copied, or installed by these switches.

Local HTTPS can use the same project-layout store with
`AIR_WEB_BMNG_DATA_ROOT`. The external mount validates the pinned manifest
and resolves only canonical BMNG member filenames inside the physical tree.
An external missing member returns 404 rather than mixing two roots. A
loopback TLS smoke served a real external JPEG and the ordinary index
(HTTP 200), and a missing external JPEG returned 404.

- Pins and budgets: `tools/helpers/indexed-bmng-imagery-contract.mjs` (sourced from
  `engine/world/bmng-pyramid-source.mjs` and `bmng-source.mjs`).
- Build export: `native/tools/export-indexed-bmng-contract.mjs` →
  `indexed-bmng-contract.rs` in `OUT_DIR`.
- Browser reference consumer: `env/browser/indexed-imagery-pack.mjs`.

## Implementation

- `native/src/world/indexed_bmng_imagery.rs` — `probe_installed_indexed_bmng_pack`,
  `resolve_z7_tile_metadata`,
  `load_verified_z7_tile_jpeg`, `admit_indexed_bmng_z7_window_atlas` (one manifest +
  `levels/7.json` read per call; only window columns/rows + four JPEGs verified; CPU
  1024² RGBA via shared `stitch_tile_rgba8_into_atlas`).
- `tools/helpers/indexed-bmng-imagery-contract.mjs` — `indexedBmngZ7WindowPlan(x0, y0)`
  mirrors `imageryWindowAt` tile order and `terrain_tile` ABI for tests.
- Contract tests: `native/src/world/indexed_bmng_imagery.rs` (`#[cfg(test)]`, labeled
  temp fixtures) and `tests/native-indexed-bmng-imagery-contract.test.mjs`.
- Windows demo packaging (opt-in, offline): `tools/native-demo-package.mjs`
  `--bmng-tiles-lod <absolute verified tiles-lod dir>` copies only the
  `verifyBmngPyramidPack` layout into the staged package at
  `assets/world/imagery/nasa-bmng-august/tiles-lod`. Default staging omits the
  pyramid (preserves package size). `package-manifest.json` records bounded
  `files` / `totalBytes` (all release assets), `jpegFiles` / `jpegBytes` (audited
  against `verifyBmngPyramidPack`), and manifest v3 identity — not per-tile
  hashes or pack source absolute paths. Overlap
  between pack source and output is rejected before `mkdir`. Helper:
  `tools/helpers/native-bmng-pyramid-stage.mjs`.
- `native/src/world/indexed_bmng_imagery_residency.rs` — `imagery_window_at_z7` camera
  plan (same geometry as `imageryWindowAt`), published-window hysteresis, one inflight
  admission tagged by scene activation + grid anchor, verified atlas + `terrain_tile`
  staged for frame boundary, two-strike window failure (no per-frame retry), coarse
  parent when opt-in off or admission fails.
- `native/src/gfx/indexed_bmng_imagery_residency_host.rs` — bounded off-frame
  `admit_indexed_bmng_z7_window_atlas` thread; `publish_spawn_imagery_atlas` upload.
- `native/src/gfx/renderer.rs` — env/auto admission at `load_scene`, indexed BMNG
  wins over spawn satellite; auto skips warmup when probe fails.
- `native/src/gfx/shader_profile.rs` — `NativeIndexedBmngImageryAdmission` precedence.
- Behavioral tests: `tests/native-indexed-bmng-imagery-residency.test.mjs`, Rust unit
  tests in residency + `imagery_window_at_z7`.
- Opt-in GPU HDR gate (`0b8fb5ab7`): `native/src/gfx/earth_spawn_imagery_gpu_tests.rs`,
  `gfx::earth_spawn_imagery_gpu_tests::native_indexed_bmng_imagery_readback_gpu`
  (`#[cfg(test)]` module wired in `native/src/gfx/mod.rs`).

## Limits

- Requires installed pinned `tiles-lod` tree under `INDEXED_BMNG_PACK_ROOT_REL` for
  production resolves; the **11-file adjacent-z7 QA chain** lives under a separate
  `AIR_INDEXED_BMNG_QA_FIXTURE` project root and must not be confused with the
  worktree’s default `assets/world/imagery/…` install (GPU gate still loads coarse
  parent BMNG from `project_root()` while admitting JPEGs only from the QA root).
- Camera picks one z7 2×2 window at a time (not browser multi-window LRU); no z1–z6
  tile IO, no streamed detail pack, no Orbit/Lab wiring.
- Same optional warmup terrain `MipmapPass` gate as spawn imagery: `load_scene` clears
  host mips with pending `adopt_warmup_terrain_mips(None)` before matching warmup ready,
  then adopts `Some` when ready; warmup completion without mips calls
  `block_warmup_terrain_mips_unavailable` (definitive coarse session). `poll_admission`
  drains transport while Planet demand is off so departure cannot retain a completed CPU
  atlas; only the selected imagery mode observes/publishes per frame.
- If both `AIR_NATIVE_EARTH_SATELLITE_IMAGERY=1` and
  `AIR_NATIVE_INDEXED_BMNG_IMAGERY=1`, only indexed BMNG residency runs.
- Single z7 tile or one 2×2 window atlas per admission call; no metadata LRU.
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

**On-disk layout after staging**

```text
<AIR_INDEXED_BMNG_QA_FIXTURE>/                    ← env: admission project root
  assets/world/imagery/nasa-bmng-august/tiles-lod/  ← pinned PACK_ROOT_REL leaf (11 files)
    manifest.json
    levels/7.json
    columns/7/{127,128,129}.json
    7/{127..129}/{47,48}.jpg
```

**Staging** (`tools/prepare-indexed-bmng-qa-fixture.mjs`): argument is the
**absolute path of the `tiles-lod` leaf directory** that will receive the chain
(not the QA env root). The leaf itself must not exist yet (`mkdir` non-recursive);
its parent directory must **already** exist (intermediate parents are not created
recursively). Typical pattern: create
`…/assets/world/imagery/nasa-bmng-august/`, then stage into
`…/assets/world/imagery/nasa-bmng-august/tiles-lod` and set
`AIR_INDEXED_BMNG_QA_FIXTURE` to the directory that contains
`assets/world/imagery/nasa-bmng-august/tiles-lod`.

```text
node tools/prepare-indexed-bmng-qa-fixture.mjs <absolute-tiles-lod-destination>
```

Optional `[https://airengine.tech/]` site override. Tests:
`tests/indexed-bmng-qa-fixture-contract.test.mjs` (geometry/pins only, no network).

Rust QA opt-in (no runtime wiring): set `AIR_INDEXED_BMNG_QA_FIXTURE` to the
root above, then run the ignored `qa_fixture_admits_west_and_east_windows_from_env`
in `native/src/world/indexed_bmng_imagery.rs`. That test alone performs a **CPU
witness** on the two admitted 2048² RGBA atlases from real shared JPEGs:
west **right** half (column 128) equals east **left** half row-by-row; west
**left** vs east **right** (columns 127 vs 129) must differ; east
`imagery-window/7/128/47` bounds are `lon_min = 0°`, `lon_max = 2.8125°`
(z7 step `180/128`).

## Verification record (2026-12-01, docs-only)

**CPU (prior coordinator run on this line):** `cargo test --lib` for indexed BMNG
modules reported **20 passed, 0 failed, 1 ignored** — the ignored case is
`world::indexed_bmng_imagery::qa_fixture_admits_west_and_east_windows_from_env`
(real adjacent-z7 seam RGBA witness). The **11-file** QA tree was **not** staged
locally, so that seam test did not run against live JPEGs.

**Compile-only (this batch):** `cargo check --tests` (offline, `native/Cargo.toml`)
completed for the library test graph including the new GPU module; **no GPU adapter,
no ignored-test execution, no full Planet frame, and no FPS proof**.

### Opt-in GPU HDR readback (`0b8fb5ab7`)

Test: `native_indexed_bmng_imagery_readback_gpu` in
`native/src/gfx/earth_spawn_imagery_gpu_tests.rs`.

`#[ignore]` message (exact):

```text
Opt-in indexed BMNG GPU HDR QA; AIR_GPU_BACKEND=vulkan|dx12; AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU=1; AIR_INDEXED_BMNG_QA_FIXTURE project root with staged 11-file tiles-lod; production admit_indexed_bmng_z7_window_atlas + publish_spawn_imagery_atlas (not spawn quartet); primary-only WorldDry
```

**Required environment (exact names):**

| Variable | Value |
| --- | --- |
| `AIR_GPU_BACKEND` | `vulkan` or `dx12` |
| `AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU` | `1` |
| `AIR_INDEXED_BMNG_QA_FIXTURE` | Absolute path to QA **project root** containing `assets/world/imagery/nasa-bmng-august/tiles-lod/` with the staged **11 files** (not the worktree asset root unless you explicitly stage there) |

**What the gate exercises (when run):**

1. Production `admit_indexed_bmng_z7_window_atlas` on west window
   `imagery-window/7/127/47` (`x0=127`, `y0=47`) under `AIR_INDEXED_BMNG_QA_FIXTURE`.
2. Worktree `project_root()` coarse parent via `DecodedSceneTextures::load_for_scene`
   (`WORLD_ONLY`, **no** fixed spawn quartet preload — `tile_abi` must stay `None`).
3. Runtime GPU path `publish_spawn_imagery_atlas` (mipmapped upload of admitted 2048²
   RGBA into the reserved spawn terrain slot).
4. Primary-only `ShaderProfile::WorldDry` harness: nadir HDR compare at **inside**
   witness 23°N / 0°E (`terrain_tile` off vs published ABI on → L1 Δ must exceed
   `COLOR_MIN_DELTA`) and **outside** witness 60°N (must stay on parent fallback,
   Δ < `FALLBACK_EPS`).

DX12/DXC follow-up using the existing release test binary on RTX 3060 Ti:
1 passed in 14.29 s. Real pinned 11-file fixture: west-window HDR delta
0.052001953 inside, zero outside; west -> overview -> east transition
reported east delta 0.021728516. Native app windows were not touched.
The checkout's default asset root contains only z7 columns 127-129, and
the default-install CPU check fails on missing column 0. This separate
fixture run does not qualify the default install or full-world coverage.

External-root DX12/DXC follow-up: set `AIR_NATIVE_BMNG_DATA_ROOT` to the same
absolute fixture project root as `AIR_INDEXED_BMNG_QA_FIXTURE`. The updated
test deliberately supplied a default path with no manifest to the residency
host. On RTX 3060 Ti it passed in 17.88 s, with the same west/east HDR deltas
and exact outside fallback. That proves worker admission and frame-boundary
publication from the external root, not an installed whole-world package.

**Exact `cargo` invocation** (library crate `air_native`, module path from
`native/src/gfx/mod.rs`):

```powershell
$env:AIR_GPU_BACKEND = 'vulkan'   # or dx12
$env:AIR_RESOURCE_ROOT = (Get-Location).Path # checkout with base assets
$env:AIR_NATIVE_INDEXED_BMNG_IMAGERY_GPU = '1'
$env:AIR_INDEXED_BMNG_QA_FIXTURE = '<absolute-qa-project-root-with-11-file-tiles-lod>'
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib gfx::earth_spawn_imagery_gpu_tests::native_indexed_bmng_imagery_readback_gpu -- --ignored --exact --nocapture
```

This is **not** residency-frame proof (`AIR_NATIVE_INDEXED_BMNG_IMAGERY=1` host
poll/adopt), not browser parity, and not a substitute for staging
`qa_fixture_admits_west_and_east_windows_from_env` when validating the real column-128
seam on CPU.

## Runtime witness — local indexed pyramid + descent capture (2026-12-02, internal)

Independent Windows QA on RTX 3060 Ti with **`AIR_NATIVE_BMNG_DATA_ROOT=D:\AirWorldData`**
(installed global `tiles-lod`; coordinator pins **43 688** JPEGs /
**967 641 715** bytes, manifest SHA-256
`6c8df0166ea5bebd64af74e35a1b99fec591f4af9ce2b5f81563a8a8eccb07e7`).
Default product behavior unchanged; witness is opt-in env only.

**Receipt paths (coordinator machine, not copied into repo):**

- Logs: `D:\AirBmngSeamQA\local-pyramid-residency-vulkan.stderr.log`,
  `local-pyramid-residency-dx12.stderr.log`, `local-pyramid-relief-vulkan.stderr.log`,
  `local-pyramid-relief-dx12.stderr.log`
- Pairs metadata: sibling `earth-bmng-descent-capture-1796208107431` (Vulkan residency),
  `…8154834` (DX12 residency), `…8260938` (Vulkan relief), `…8375592` (DX12 relief)
  each with `pairs.jsonl` + ten PNGs (five before/after at zoom transitions).

**What was exercised:** moving oblique `AIR_NATIVE_BMNG_DESCENT_QA` schedule
(35 s, 23 N / 0 E) with indexed residency on and swapchain capture enabled.
Warmup profile **`world-dry`** without `AIR_PLANET_GLOBAL_RELIEF`, or
**`world-dry-relief`** with `AIR_PLANET_GLOBAL_RELIEF=1`. Both backends published
z3→z7 windows (`imagery-window/3/7/2` through `7/127/47`) with CPU
upload-submit **~0.55–0.81 ms** in logs; `pairs.jsonl` agrees on window keys and
per-pair `upload_submit_ms`. Captures are **log/swapchain witness only** — not
visual acceptance, not worldwide install proof, not browser streaming.

**Startup notes (WorldDryRelief, same adapter):** first Vulkan capture stderr logs
`directPrepare` **16424 ms** and `atmosphere` **7430 ms** before `Shared Pro base ready`;
a following warm Vulkan stderr (`local-pyramid-relief-vulkan-warm.stderr.log`) logs
`directPrepare` **8 ms** / `atmosphere` **7 ms** without a new cold-cache control.
DX12 relief first capture logs `directPrepare` **11720 ms**. WorldDry residency Vulkan
logged **6 ms** `directPrepare` on a driver-warm run.

**Reproduce:**

```powershell
$env:AIR_RESOURCE_ROOT = "<checkout>"
$env:AIR_NATIVE_BMNG_DATA_ROOT = "D:\AirWorldData"
$env:AIR_NATIVE_INDEXED_BMNG_IMAGERY = "1"
$env:AIR_NATIVE_BMNG_DESCENT_QA = "1"
$env:AIR_NATIVE_BMNG_DESCENT_CAPTURE = "1"
$env:AIR_NATIVE_BMNG_DESCENT_CAPTURE_DIR = "D:\AirBmngSeamQA"
$env:AIR_NATIVE_BMNG_DESCENT_OBLIQUE = "1"
$env:AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON = "0"
# Optional relief graph: $env:AIR_PLANET_GLOBAL_RELIEF = "1"
$env:WGPU_BACKEND = "vulkan"   # or dx12
.\GROUND.exe --scene earth
```

**Still open:**
PNG/image QA; compositor FPS; packaged offline demo vs external root parity;
controlled cold-cache startup comparisons. No change to public `website/docs`.
