# Whole-Planet NASA Imagery Preparation

## Latest Integration: Complete Pack And Ordinary Browser

### Publication Checkpoint

Runtime80ec143ce635323e9ab78559367175915ee6b661 pushed to main and release
branch. Clean npm build PASS65.7s/app.b89b05fccd.js, builtAt2026-10-26T23:39:06.296Z.
Trusted local HTTPS exact revision/UI/bundles, imagery root/index/eight samples
and terrain root/eight samples PASS, clean-local-*.json evidence alongside GPU
captures. No TLS protections bypassed (Node --use-system-ca uses trusted CA).
QA overlays removed by clean build; browser cleanMENU/native window preserved.
CI40421268585/build121916017398 is LIVE on fsaint-vps-2, started23:39:52Z.
This is NOT a completed deployment; inspect the same run, then exact public
assets and ordinary image. Do not restart a slow cold data preparation.

The first cook is FINISHED, PID32236 exited normally; do not restart it.
All32768 JPEGs were independently streamed through byte count, header512square
and SHA validation:677237400 tile bytes,256 column indexes. Root42055bytes,
SHA6a3081af4b4dfaac248a42dc119ed5d21fbd15d890da7396309e3a34d393800f.
Shared pins are engine/world/bmng-source.mjs. Max column21545bytes.
Actual original-TIFF comparison spans ten global tiles/30points/90channels:
max JPEG absolute error11, mean0.511111/255. Not exhaustive spatial accuracy.

Ordinary app now creates the pinned global pack in every non-lab world scene.
It reads no legacy manifest or external WMS: source-resolution z7 camera
window <=4children, <=8decoded resident images, <=4column metadata indexes.
GPU mips filter this small window; the existing global parent covers the rest,
and height>1000km clears it. This is NOT a complete multi-window planetary
imagery LOD pyramid. Root and column URLs include SHA to prevent stale HTTP
cache bytes after a release. Cancellation/deadlines belong to the scene owner.

Actual WebGPU tests/planet-imagery-gpu.html now verifies32production sampler
readbacks across Alps/Himalaya/SouthernNZ/real date line, max linear error
0.000967. Existing real/partial/mip10/synthetic/disable checks also pass,
uncaptured errors0. Evidence: docs/evidence/global-bmng-2026-10-27/gpu-state.txt.
Ordinary local Himalaya28N86.9E20km: photos4/4, Jolt/waits0/anchor6772.3m,
relief52/11, atmosphere+reflections ready, console errors[]. Screenshot is
STILL very coarse/soft and automated RAF~1Hz; actual sampled GPU medians
~69..89ms are NOT foreground performance acceptance. Do not label this
image finished terrain quality or100FPS. Global/fine relief remain opt-in;
this milestone does not secretly promote unaccepted geometry defaults.

Full Node1651PASS/15skip/1666total; assembly PASS. Initial integrated build
PASS64.0s (incl32k file copy), app.10c0abeb9a.js dirtyd5c44304; final clean
build/public acceptance must be recorded separately. Native runtime and
full planetary visual/LOD/FPS quality remain OPEN.

### Reproducible Distribution

tools/prepare-bmng-release.mjs reuses a completely verified pack, otherwise
downloads only missing pinned originals, <=2stream workers/no retry,
15min/file, exact lengths+SHA, exclusive temporary and no-replace publication.
Corrupt existing originals are preserved/rejected. It retains the EXACT
tracked LF-only source catalog, invokes the deterministic cooker and verifies
all32768 outputs. tools/bmng-release-pack.mjs bounds/pins root, column entries
and sequential JPEG hashes; release filters allow only cooked directory
ancestors, JPEGs, column indexes and root, NEVER raw TIFFs/row checkpoints.

npm prebuild explicitly prepares terrain AND imagery. Docker has a separate
source/catalog/recipe-keyed imagery stage; shader edits should reuse it.
Rows are removed from that generated stage before final copy; raw2.4GB TIFFs
are not in the final frontend image. Build validates the full pack; runtime
nginx receives its independent data layer. CI now runs strict HTTPS exact
root/index/eight-global-tile probes BEFORE success notification. No new
Telegram network-test cards were sent. Cold Linux cook/deploy and cache reuse
are not proved by local success: verify the real CI job.

Cursor job bmng-global-release-tools-20261027-v1-88d7186c timed out240.993s,
exit1/no violations, produced three draft files, NOT a completed worker result.
Coordinator reviewed/integrated them, fixed missing directory traversal and
unpinned/unbounded root, added transfer/public tests and ran actual full pack
verification. No paid retry. Scope was disjoint from app/GPU integration.

The acquisition/preparation notes below are HISTORICAL checkpoints; their
old running/not-selected status is superseded by this section.

## Requirement And Current State

The requested result is real photographic color on the planetary surface,
with geographic detail residency, not a floating local rectangle. This
milestone prepares GLOBAL source data and an indexed consumer; it does not
yet prove ordinary scene integration, deployment, visual quality or FPS.
Existing ETOPO relief remains a separate numerical elevation source.

All eight August 2004 NASA BMNG GeoTIFF quarters were actually downloaded
into permanent assets/world/imagery/nasa-bmng-august/source. Total bytes:
2422801564. Tracked source-manifest.json SHA256:
1f347fc6c5e61309154d1d2fadccb91581d026e62a61752fccd494aa60eb074e.
Each quarter is21600square, RGB8, pixel-area EPSG4326,15arcsecond spacing.
The source is approximately500m, NOT detailed city/close-up photography.
The recorded SHA values pin the acquired bytes; they are not independently
published NASA checksums. Attribution/source page is retained in the catalog.

## Implementation

- tools/acquire-bmng-global.mjs checks exact official NASA page links, HEAD
  length/ETag, streams two bounded downloads, records SHA and validates raster
  encoding/georeferencing before atomic no-replace publication. Completed
  files are rehashed/reused. Unknown existing files are preserved and rejected.
  Failed transfers are removed, not range-resumed. Do not download again.
- tools/cook-bmng-global.mjs verifies all source hashes and cooks32768 JPEG90
  512square ERP z7 tiles. One global row stripe avoids decoding whole images
  or repeated full-width strips for every tile. Texel-center sampling wraps
  longitude, clamps poles and interpolates RGB in linear light across all
  source-quarter joins. Output spacing~306m OVERSAMPLES the500m source.
- Row checkpoints pin source catalog, recipe, quality and every tile hash.
  Resume verifies completed rows and regenerates damaged rows. Root version2
  becomes complete only after128 rows and256 independently hashed column
  indexes. beginBmngGeneration preserves an existing complete root during
  verification; the already-running first cook predates this resume-only fix.
- env/browser/indexed-imagery-pack.mjs accepts ONLY complete version2 roots,
  checks paths, byte budgets, column SHA and all128 entries before caching.
  Default four-column LRU (allowed2..8); JSON responses <=64KiB. IO lifetime,
  concurrency and deadlines belong to the calling imagery owner.
- env/browser/planet-imagery.mjs accepts the explicit indexedPack port and
  verifies JPEG hashes through the existing decode/upload path. It is NOT yet
  selected by the ordinary app. Legacy remote children now fail independently,
  with <=2 IO workers, serialized atlas publication and actual worker drain
  before replacement. A stalled first child no longer hides three good ones.
- .gitignore/.dockerignore and tools/terrain-release-assets.mjs exclude raw
  TIFFs AND unaccepted candidate tiles from release copies. Ignored assets
  are permanent and must be preserved before worktree archival.

## Evidence

25 targeted Node tests pass: bmng-resampling, bmng-source-geometry,
indexed-imagery-pack and planet-imagery-host. They cover asymmetric vertical
samples/equator/poles, date seam, source geometry, complete-root resume,
actual pretty-printed index sizes, LRU, hash rejection, cancellation, indexed
host publication and stalled-child progressive loading. They do NOT execute
the actual complete TIFF-to-JPEG pipeline or GPU imagery transport.
Full npm test:1644passed/15skipped/1659total, exit0. npm run build PASS,
10.6s bundler; local dirty revision92de7db8, app.7978e99642.js. Build is NOT
runtime acceptance. tools/verify-bmng-cook-samples.mjs --north actually decoded
five cooked northern JPEGs and independently sampled their original GeoTIFFs
at15points/45channels: max absolute JPEG error11/255, mean0.6/255, PASS.
This is northern point/color evidence, not complete global or visual proof.

Acquisition terminal85830 finished0; log .air-agents/bmng-global-acquisition.log.
Cook PID32236 was authoritatively LIVE at row71/128,18176tiles; sampled RSS
568102912bytes, NOT measured peak. Log .air-agents/bmng-global-cook.log.
Recheck process and row checkpoints before continuing. NEVER duplicate the
cooker because a terminal wait expires. It can safely continue between turns.

Codex specialist01a17a7d-aaf9-78b3-9714-c8213c9e2857 completed independent
review/6tests, now closed. Its complete-root and vertical-test findings were
fixed above. Earlier Cursor nasa-wmts-source-research-20261027-v1-998191aa
completed139.737s/exit0 but external tools were rejected:0/3 HTTP checks.
Coordinator separately verified static NASA sources and acquired all eight.
GIBS capabilities request timed out after16384/5316561bytes; that partial file
is NOT valid service metadata. Do not blindly substitute GIBS WMTS indices:
their tile matrix differs from Air's ERP grid.

## Remaining Gates

Finish and independently verify the whole cooked pack, including actual
JPEG geography/quarter/polar samples. Connect ordinary planetary imagery
selection and bounded residency, preserve global parent outside coverage,
and verify actual GPU images/errors/frame times. Add pinned reproducible
distribution (not developer-only ignored files) and verify exact public
bytes after the real deployment. Native consumer remains open. Do not call
source acquisition, mocks, assembly, build or HTTP probes visual acceptance.
