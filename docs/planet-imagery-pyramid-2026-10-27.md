# Global Imagery Pyramid Candidate

## Clean Candidate Checkpoint

bae3b198689125f356b2754e3ca75a2a6fa07bdb is committed/pushed ONLY to the release
branch, not main; the current80ec deployment is not cancelled. Clean build
PASS64.1s/app.79b38030ca.js. Trusted local HTTPS exact revision/UI/bundles and
compatible v2 root/index/eight real tiles PASS, tracked clean-local-release.json
and compatible-v2-http.json. Clean build removed every QA overlay; production
dist still excludes v3 data. No live local acquisition/cooker remains. Skills
refreshed, existing HTTPS server/native window preserved. Full goal ACTIVE.

## Scope And Methods

The requested planet needs photographic coverage at different camera heights,
not only four highest-detail cells surrounded by the old global parent.
This candidate derives levels1..6 from the COMPLETE pinned32768tile level7
NASA pack. It does NOT acquire new/finer source imagery, enable detailed
terrain defaults or complete the full engine goal.

tools/bmng-downsample.mjs is a pure four-child NW/NE/SW/SE filter: opaque
512square RGBA children become one512square parent. Each parent pixel averages
four child texels in LINEAR sRGB, then encodes sRGB8. No gamma-space averaging,
no interpolation across different geographic quadrants and no input mutation.
50%black/white ->188 rather than128; constant/asymmetric colors and source
edges are tested. Child object has exactly four named keys.

tools/cook-bmng-pyramid.mjs first verifies the whole pinned base pack, then
hard-links all32768 level7 JPEGs into permanent assets/world/imagery/
nasa-bmng-august/tiles-lod. It decodes only four child JPEGs at a time for each
parent, creates10920 new JPEG90 tiles, and checkpoints completed rows by
recipe/base hash/tile SHA. Target43688tiles over levels1..7, one serial process,
no network. Immutable source and completed base pack are not rewritten.
Restart verifies existing rows rather than assuming checkpoint existence.
Foreign/unknown generations are preserved/rejected; complete root stays
unchanged until new complete publication. No recursive data cleanup.

Version3 root contains seven SHA-pinned level indexes, not508column entries.
Each level references bounded column indexes; each column covers exactly2^z
rows. Root/levels/columns <=64KiB. This avoids exceeding the root byte budget
or parsing a43688entry monolith. base-manifest.json pins exact base metadata;
tools/bmng-pyramid-pack.mjs independently verifies complete coverage, all
JPEG headers/lengths/SHA and level7 column identity against that pinned base.

env/browser/indexed-imagery-pack.mjs supports both the shipped v2 format and
candidate v3: <=2level-index LRU, <=4column-index LRU (config2..8), hashed URLs,
schema/path/count/SHA checks and caller cancellation. It exposes height->zoom
for v3, retaining z7 for v2. env/browser/planet-imagery.mjs uses that selection
and pack-specific maximumHeight, retains <=8decoded tiles, and fails closed
rather than fetching WMS when a permanent pack has no requested level.
Existing public/default factory STILL uses v2/<=1000km until v3 data, actual
GPU sampling, distribution and public delivery have passed their gates.

## Current Evidence And Live Work

Latest: cooker PID23480/session23501 is FINISHED normally. All43688tiles /
967641715logical JPEG bytes, root1735bytes/SHA
6c8df0166ea5bebd64af74e35a1b99fec591f4af9ce2b5f81563a8a8eccb07e7 are
complete. Independent full header/size/SHA/base-provenance verification PASS.
Pins live in engine/world/bmng-pyramid-source.mjs; the original bmng-source.mjs
is byte-unchanged, so a future child Docker stage can reuse the base imagery
stage without re-downloading originals or recooking level7.

Independent actual parent/child JPEG comparison:216channels over six parent
levels, max absolute byte error12, highest level mean1.417/255. Actual browser
tests/planet-imagery-gpu.html?pyramid=1 selected7..1 at20km/200km/400km/800km/
1600km/3200km/6400km, verified8production sampler values EACH (56total), max
linear-color error0.001880, GPU errors0. Existing32global v2/partial/mip10/
dateline/disable tests also PASS. These are sampler/selection/residency proofs,
NOT ordinary full-scene appearance, motion quality or foreground performance.
Tracked evidence docs/evidence/imagery-pyramid-2026-10-27. QA copied ONLY59
selected actual data/dependency files into local dist; NOT a full v3 release.
Browser returned to ordinary localMENU. This overlay must be removed by the
final clean build, not mistaken for reproducible distribution.

Ordinary global factory STILL v2. v3 candidate remains excluded by production
release filter until its distribution, whole-scene and public gates. No new
main runtime push cancels current80ec CI40421268585. Log download probe returned
a redirect but transfer failed; no terminal CI failure inferred or job restarted.

Full npm test1660PASS/15skip/1675total. Nine new dedicated filter/index/
checkpoint tests also pass; existing v2 loader/host regressions pass. These
are CPU/data-contract tests, NOT actual pyramid JPEG/GPU/image/FPS acceptance.
Cursor bf68f37e completed147.535s/exit0/no violations, two disjoint files,
4tests. Coordinator reviewed/integrated and added exact-key rejection,
hierarchical IO, generation/unknown-file tests and live cooker. No paid retry.

Historical live checkpoint: PID23480/session23501 was LIVE at z6 row51/64,
39296files including32768base, log .air-agents/bmng-pyramid-cook.log.
Sampled RSS~335..348MB is NOT peak-memory or throughput benchmarking.
Current live process predates the base-manifest copy addition; coordinator
copied the exact pinned base manifest into its candidate once, SHA verified
6a3081af4b4dfaac248a42dc119ed5d21fbd15d890da7396309e3a34d393800f.
The later complete proof above supersedes this running/partial checkpoint.
Do NOT restart acquisition/cooking; all data remains permanent ignored assets.
Build before metadata split PASS74.4s/bdebbb99dirty/app.87f6d6d885.js; this is
assembly/package evidence, not whole-scene v3 acceptance. Final clean build
after commit is separate.

The previous runtime80ec143c CI40421268585 remains in progress on
fsaint-vps-2; do NOT cancel it with an unaccepted runtime push. No public
imagery success claimed until its exact byte probes and ordinary GPU check.
Native31248/server15260 preserved. No new browser/native windows or servers.

## Next Gates

Whole pack, parent-color and GPU sampler/height-selection gates above pass.
Next integrate source-keyed reproducible distribution as a child of existing
imagery stage; keep package.json/base stage inputs unchanged to preserve its
cache. Prepare/verify v3 during ordinary builds, exclude raw/row checkpoints,
and retain v2 compatibility without duplicating all677MB (e.g. controlled
nginx alias to v3 level7 plus pinned base-manifest). Verify local/public v2
and v3 exact-byte probes and ordinary planetary views, not only this sampler
fixture. Do not cancel current80ec CI with a premature runtime push. Publish
the next accepted stage and verify its actual public revision.
No close-up detail finer than500m can come from this NASA source; finer source
research/evidence is in docs/geographic-imagery-sources-2026-10-27.md.
