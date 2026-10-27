# Global Imagery Pyramid Delivery

## Current Delivery And HTTP Compression

Completed75e6 build log121956102003 has now been downloaded and inspected
(36915bytes/SHA9a9c0daf...). Terrain#22, base imagery#26 and pyramid#32 RUN
stages are ACTUALLY CACHED; nginx#47 executes and passes syntax/config tests.
Selected original records and raw-log hash:
`docs/evidence/planet-surface-2026-10-27/release-cache.json`. This supersedes
the older uninspected-cache note below; no job was restarted.

Final75e6bb6708be67aa94e271e934ab6bfe2d9ca82d PUBLIC VERIFIED.
CI40433355654 SUCCESS: build121956102003 ended01:37:30Z,
deploy121957133599 ended01:38:02Z. Actual HTTPS exact revision/UI/bundles and
v3 all7indexes/nine JPEG samples PASS. builtAt01:36:57.567Z,
app.9716cc718e.js. CI v2/ETOPO gates also passed. Build duration3m8s is not
proof of specific layer cache reuse until completed logs are inspected.
This supersedes earlier pending status below; don't rerun the success job.

Runtime9da933a5d00bac10612232df72870ea251679aa3 is public. CI40428402159 finished: image build
121939822040 SUCCESS at01:27:02Z, deploy121953728148 FAILED at01:27:40Z in
the public v3 verifier. Actual public exact9da/UI/bundles and v2/ETOPO samples
pass. The v3 root is correctly deployed, but Caddy gzip gives Content-Length823
and Fetch decodes to1735bytes with the pinned6c8df016... SHA. The verifier
mistook compressed wire length for decoded asset length. Browser index IO
already validates decoded size/SHA and was not affected by that exact check.

Fix `tools/verify-bmng-pyramid-release.mjs` checks exact Content-Length only
for identity encoding; compressed declared size still has a wire budget,
and all decoded stream size/SHA/deadline/redirect checks remain enforced.
13targeted tests include gzip/br/deflate, corrupt/truncated/overflow bodies
and wire-budget failures. Fixed probe passes actual public root/all7indexes/
nine photographs. This is an executed HTTP data check, not an image/FPS claim.

Scoped main fix75e6bb6708be67aa94e271e934ab6bfe2d9ca82d changes ONLY verifier
and its tests; unpublished camera rendering is deliberately excluded. New
CI40433355654/build121956102003 started01:34:22Z on fsaint-vps-2 and is live.
Poll that exact handle; do not rerun terminal9da or send Telegram test cards.
Success notification and actual new cache behavior are not yet accepted.

## Earlier Local Checkpoint

Runtime9da933a5d00bac10612232df72870ea251679aa3 pushed main+release branch.
Clean build PASS130.5s/app.dd0dd4d2bb.js, builtAt2026-10-27T00:42:45.989Z.
Trusted localHTTPS exact revision/UI/bundles, v3 all-level/nine-tile probe,
compatible v2 eight-tile probe and ETOPO eight samples PASS, clean-local-*
evidence. Four actual filesystem witnesses have same inodes/nlink2 across
v2/v3 paths (local-hardlinks.json); no second JPEG payload copy. Docker daemon
is unavailable locally (named pipe absent), so executed nginx -t and actual
cache reuse remain CI gates. Source configuration tests are not that proof.
Next inspect NEW9da CI, public exact bytes/old+new routes and ordinary scene;
do not call a push or a transient run:null a completed/failed deployment.
Actual new run40428402159 is IN_PROGRESS, build121939822040 on fsaint-vps-2,
started2026-10-27T00:45:24Z. Preserve this live handle; do not restart a slow
derived-data cook or send additional Telegram network-test cards.

The completed80ec build log was actually downloaded after terminal success:
all8sources READY by76.29s; last row128/128 at2526.1s, full32768tile verifier
at2541.1s. This was real expensive cold generation, not merely a cache label.
Selected original log lines are base-ci-excerpt.json. The next child stage
must prove reuse of those unchanged base inputs before claiming avoided work.

## Prior Public Delivery Confirmed

Runtime80ec143ce635323e9ab78559367175915ee6b661 CI40421268585 SUCCESS.
Build121916017398 on fsaint-vps-2:23:39:52Z..00:26:28Z; deploy121933150655
finished2026-10-27T00:27:03Z. Exact public revision/UI/bundles, v2 pinned root/
eight geographic JPEGs and ETOPO root/eight samples independently pass.
Actual public Himalaya28N86.9E/200km has4/4photos, Jolt6772.3m/waits0,
relief52/11/atmosphere ready, errors[]. Reflections still compiling/~1Hz
automation: NOT foreground performance or finished geographic quality.
Tracked public-v2* and public-base* evidence is in the directory below.

## Shared Data And Build Contracts

The ordinary global factory now uses pinned BMNG_PYRAMID. It selects1..7 by
height and retains the same bounded atlas, image cache and metadata LRU; no new
GPU shader/pass/texture is introduced. Height is a heuristic, NOT a complete
screen-footprint/oblique-view or multi-interest LOD policy. Source remains500m.

tools/prepare-bmng-pyramid-release.mjs first validates/reuses the whole complete
v3 pack; otherwise prepares the pinned base, derives parents and validates all
43688headers/lengths/SHA/base identity. tools/build.mjs invokes it BEFORE
deleting old dist. package.json/base imagery stage inputs are unchanged from
80ec, so this feature does not invalidate raw/base preparation cache keys.
Actual server cache reuse is a separate CI evidence gate.

Docker imagery-lod inherits imagery and copies only new pyramid pins/recipe/
helper inputs. It prepares the immutable data once, removes generated row
checkpoints, and final nginx receives that separate967MBlogical data layer.
Frontend build validates/copies approved v3 assets, never source TIFFs/rows.
Raw originals and all local cooked packs remain PERMANENT assets, not deleted.

v2 compatibility is deliberate: local static builds create33024exclusive
hard links from v3 level7/column indexes plus the pinned42KBbase manifest.
Production nginx internally aliases exactly those legacy URLs to the v3 data
and base-manifest; it does not duplicate677MB or issue external redirects.
Unknown paths404. The final image executes nginx -t before publication; this
has NOT been executed locally without a working Docker runtime.

tools/verify-bmng-pyramid-release.mjs verifies trusted HTTPS/no credentials,
bounded exact bytes+SHA with30s deadlines, all seven level indexes and nine
geographic JPEG probes. v2 and v3 public checks gate the same existing
deployment success card. No extra Telegram connectivity-test messages.

## Evidence And Open Gates

Node1677PASS/15skip/1692total and pass assembly PASS. Independent Codex agent
Zeno/01a17ab7-6446-7572-9dd4-2599609828fd delivered ONLY public verifier/tests,
11/11PASS, coordinator reviewed, agent closed. No network/renderer work delegated
or savings invented. Integration adds actual full-pack reuse/mtime proof,
exclusive link/preservation tests, base-stage isolation and nginx route tests.
Those nginx tests inspect source, NOT executed nginx. CI nginx -t/public HTTP
must independently prove the deployed host behavior.

Local integrated dirty706851be build PASS127s/app.09b7e5c8f4.js; trusted local
v2 root/eight samples and v3 root/all7levels/nine samples PASS. Actual ordinary
Himalaya200km selected6/94/21,4/4photos, Jolt/atmosphere and console errors[].
Screenshot shows visible mountain chains/lakes, still limited by500m source.
Automated~1Hz/GPUmedian~84ms are NOT a controlled foreground benchmark or a
performance improvement. Evidence docs/evidence/imagery-distribution-2026-10-27.

Native photo/DEM consumer, finer imagery/masks/projection, global detailed
terrain default/poles/far-camera residency, full visual quality/FPS and every
other original goal requirement remain OPEN. This is a delivery milestone,
not completion of the engine goal. Final clean build, next commit/CI/public
revision and actual cache behavior must be recorded before release acceptance.
