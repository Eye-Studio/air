# Ordinary Rocket Source-Bank Migration

## Executed Path

`AIR_ROCKET_SOURCE_MIGRATION=1` in `tools/rocket-rhi-frame-gpu.mjs` creates the
actual selected RHI with single-point-v3 and the real actor packet/32frame
words, prepares core/reflections, and renders the baseline. It then calls the
ordinary `rhi.prepareGlobalRelief` with the actual composed pair packet while
continuing paced, serial GPU-fenced frames. Only a ready transaction commits;
the subsequent view packets carry64frame words. No experimental shader graph,
full-bank substitute, second renderer or manually prepared pair is used.

This mode requires the authored UI lighting diagnostic, actual camera residency
and three views; ordinary static-pair verifiers reject its tagged input. The
separate `validateRocketSourceMigrationCapture` checks both sides and every
interim frame. Parent owner has a900s bound; transaction has360s and10000frame
bounds. This is not a browser RAF/UI/streaming or ordinary FPS capture.

## Results

Selected source runtime263b31486 (docs-only successor480d35e5b), RTX3060Ti/D3D12.
Owner28440 completed0 in435.239s, no GPU errors/warnings. Transition preparation
took283.928s and8089submitted interim frames. All retain current=single-point-v3,
requested=point-pair-v3-v4 until explicit commit. Final current/requested are
pair, state=ready, core/base reflections ready. No full-bank fallback occurred.

Interim GPU median/P95:10.420224/11.796480ms. Host draw-through-fence/sample-wait
median/P95:12.3625/17.7822ms, maximum253.6477ms. The imposed16ms pacing is NOT
included in those host samples, and these serial-fenced timings are NOT FPS.
The recorded path does not reproduce a sustained333ms frame.

After commit, ground/horizon/sky medians are6.225920/11.468800/2.883584ms.
All three RGBA outputs are byte-identical to the earlier prepared initial-pair
UI-lighting run. Post-commit view cohorts have12warmup+28measured frames each;
zero measured buffer/texture allocations or image uploads. No controlled paired
performance-improvement claim follows from comparing separate sequential runs.

Pipeline-operation times (milliseconds):

| Source | Direct | Specular | Solar |
| --- | --- | --- | --- |
| Initial Single Point | 44820 | 44396 | 24367 |
| Requested Pair | 98486 | 103059 | 37628 |

Session cache ends23entries/5hits/23misses/pending0. This confirms substantial
sequential preparation for two source banks, not isolated compiler CPU time or
proof that driver cache is cold. It does not prove this is the user's3FPS cause.

## Evidence

`docs/evidence/rocket-source-migration-20261111/capture-v2.json.gz`:608083bytes,
SHA256 `f7b3fbb2f4ed1692c8292abe1e5a528147d292d5b1e6c11b939bcbdb1e2d6091`.
Forty raw files and169source identities use two explicitly SHA-authenticated
parent archives (original camera v2 and UI-lighting v2). The actor packet is
losslessly reconstructed from the target prefix with five unsigned-word
patches, then checked against its ORIGINAL full-byte SHA. This avoids another
11MB duplicate; it is not a weakened numeric comparison or synthetic input.
Untracked full-archive drafts are not accepted evidence.

`tests/rocket-source-migration-capture.test.mjs` validates real owner/readiness,
all8089timing frames, original actor packet, source hashes, lossless PNG/RGBA,
exact independent initial-pair output and negative source/timing/frame controls.
Combined lifecycle/exposure/UI/migration/retained-camera checks:13pass, no skips
or failures. No new product/native/browser acceptance or runtime deployment.

## Next Action

The reported browser3FPS and broad goal remain OPEN. CPU idle rebuild churn and
this frozen RHI migration do not establish its cause. Do not rerun these same
successful captures. A concrete startup candidate is to admit the shared
pair-capable bank from the start only for Rocket's known point-detail camera
workload, rather than compiling single then pair. It must first prove real
actor-v3 rendering in that bank,32/64word upload correctness, final-image parity,
startup/presentation and resource costs. It is NOT activated by this QA change;
do not silently broaden that source policy to every Earth/Lake/VR scenario.
