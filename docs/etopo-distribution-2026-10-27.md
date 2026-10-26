# Whole-Planet Elevation Asset Distribution

## Source And Contract

The complete permanent pack has2592 f32 tiles,945686016 payload bytes, plus a
433973-byte manifest pinned to SHA256
`d226a28249f8b763c1b38e84d71b6ed6f641fc99ff79ae040018f1f17da1b844`.
`engine/terrain/etopo-source.mjs` is now the shared source/pack identity for the
browser and packaging tools. The original NOAA URL, source465969062-byte SHA,
tile format, EGM2008 datum and provenance are unchanged. This is60arcsecond
elevation (roughly1.8km at the equator), NOT detailed city terrain or photography.

## Build And Delivery

`tools/prepare-etopo-release.mjs` first verifies the complete existing pack.
On a fresh checkout it downloads the pinned NOAA source into permanent
`assets/world/terrain/global/`, with a15-minute deadline, strict byte/SHA checks,
no redirect, bounded streaming writes and atomic no-replace source publication.
Failure removes only its unique partial file. An existing different/corrupt
source is never silently overwritten. The existing cooker generates the pack,
then every tile and the pinned manifest are checked before use.

`npm run prepare:terrain` is explicit; `npm run build` also invokes it through
prebuild, so clean non-Docker builds do not depend on someone's ignored files.
Existing complete assets are reused, not downloaded/cooked on each build.
`tools/etopo-release-pack.mjs` verifies all2592 sequentially, without retaining
the whole data set in memory. `tools/terrain-release-assets.mjs` now includes
exactly the known manifest/tile paths and rejects raw GeoTIFFs, partials and
undeclared addresses from release copying.

Docker uses a dedicated `terrain` stage after shared dependency installation.
Its inputs are only the source pins, tile codec, cooker and preparation/check
tools. Shader/scene edits do not invalidate that data layer. Only cooked assets
reach build/dist/nginx. `.dockerignore` excludes local ignored packs, raw TIFFs,
native target output and agent worktrees from the build context. First-time
data preparation may be slow; this is not per-scene shader loading.

nginx serves the permanent pack as binary assets with1hour cache and real404s.
CI checks public HTTPS release identity AND the pinned ETOPO manifest/eight
geographic source samples before the green deployment card. The public sample
probe is NOT an exhaustive remote download of all2592 files; full pack integrity
is a separate image-build gate. Browser residency still reads four tiles per
window with an eight-tile source cache, not the entire server data set.

## Reproduction And Local Evidence

```
npm run prepare:terrain
npm run build
node --test tests/etopo-release-pack.test.mjs tests/build-provenance.test.mjs
node tools/verify-etopo-release.mjs https://localhost:4173/
```

Local Node24 requires the existing trusted LAN certificate through system CA
(`node --use-system-ca ...`), not disabled TLS validation. All packaged tiles
were independently checked after build: `docs/evidence/etopo-distribution-2026-10-27/local-pack.json`.
Actual local HTTPS manifest/eight-source probes passed: `local-https.json`.
Official NOAA HEAD returned HTTP200/465969062 bytes; download success was not
re-exercised locally because the complete verified permanent pack already exists.
Negative tests cover HTTP failure, announced overflow, truncation, cancellation,
manifest/tile corruption and preservation of an unrelated source file.

Current-worktree full suite1630PASS15skip1645total16.30s. Warm normal build
completed its bundling phase in9.5s, in addition to the prebuild pack check.
The worktree contains a separately uncommitted solar candidate; this local build
is NOT a clean solar/release qualification. Shared relief WGSL itself is unchanged.

Independent Codex Mendel review found a fresh non-Docker-build failure when
preparation existed only in Docker. The prebuild prerequisite fixes that issue,
with a regression assertion. No other concrete source issues were reported;
review was static, and the agent was closed. Local Docker daemon is unavailable;
actual Linux image/download/cook execution must be established by CI, not claimed
from the Node checks. Production publication is pending at this document checkpoint.

## Public Release9a7d25e5

Runtime9a7d25e506cb267ac33839e2e8ba146f53151383 is PUBLIC VERIFIED.
Actions40409018859 succeeded on fsaint-vps-2: build121874233487 finished
22:10:45Z; deploy121879345103 finished22:12:19Z on2026-10-26.
The actual Linux terrain stage cooked all2592 tiles with reused0 and verified
the exact pinned manifest,437s including first source preparation. The same
image's normal prebuild then reused that complete pack. Job excerpt is
`ci-data-stage.txt`; this is actual execution, not a cache-only assumption.

BuiltAt22:08:41.116Z, app.5672ce279e.js. Exact public revision/HTML/bundle/UI
checks passed, as did public manifest/eight-tile checks and unchanged overview/
six permanent photo checks. Reports are `public-{ci,release,pack,overview-photos}.json`.
The existing Chrome tab ran the actual public Himalaya view28N/86.9E/20km:
Jolt owner, waits0, fine window52/11 and anchor6772.3m, while the same public
source sampler returns6772.25m (see public-height.json for exact value).
Console error list was empty. This confirms data/host activation outside the
original seed regions, NOT full photograph or visual quality acceptance.
The image is still obscured/soft, photo children0/4, background1FPS; no
foreground frame-cost claim. Atmosphere correction is separate work.

Later Docker layout separates the verified data from frontend into a stable
final image layer. Its warm-run acceptance belongs to the next release, not
to the437-second cold preparation above.
That next release08c4d702 is now public: CI40412903483 confirms the terrain
preparation stage CACHED, no download/cook, and public pack checks still pass.
See solar-energy-2026-10-27.md for exact provenance and remaining limits.

## Remaining Scope

Do not enable fine geography by default on the strength of these transfer checks.
Browser access remains `globalRelief=1&fineRelief=1`; the player-driven atomic
generation implementation is documented in `planet-relief-publication-2026-10-27.md`.
Fine poles, far-camera/actor multi-window selection, higher-resolution LOD,
global photographs, native consumers, lighting quality and foreground FPS are
still open. All original game/water/rocket/XR/platform gates remain active.
