# Buffered Manual Runner Recovery

## Why The Previous Recovery Recurred

The earlier retention workflow stopped immediately at the build minimum20GiB.
Deploymentf830 started only54.2MiB above that minimum. The next shader-path
publicationd9d393548 failed before building, at20,693,776KiB free on root
(job127717269664,2026-11-06T04:45:36Z). This is not an NVIDIA compile failure.
The previous successful release/publication remains separate evidence.

## Policy Change

Commit `eb041217884b91379bca8ba050c56a54b0dc5ee9` changes only the existing
MANUAL image-retention workflow and its tests. `target_free_gib` is a choice:
20/25/30GiB, default25. The loop stop and final validation use that selected
target. The deployment minimum remains20GiB; no safety gate was lowered.

The GitHub expression emits only fixed allowlisted literals into the remote
shell, including for API submissions; unknown input becomes `invalid` and
rejects before hostname/Docker inspection. There is no raw input interpolation.
Existing predicates remain: expected host/runner/default Docker context, refuse
active classic Docker build, only two local Air repositories/40-hex release tags,
older48h, keep newest10per repository, exclude container-referenced image IDs,
no force, at most40removals. No automatic/scheduled cleanup or broad pruning.
World assets, containers, volumes, unrelated repositories and remote GHCR tags
are not deleted. Keeping rollback/cooked caches is preferred over filling target
by weakening these predicates. A bounded failure requires review, not retry.

One Codex worker extended safety tests. Coordinator reviewed and ran12focused
workflow tests: allPASS/no skips,1.385s. Tests distinguish static workflow guards
from actual Git Bash execution of the extracted allowlist case and selected
target boundary predicates. This does not emulate Docker or prove live cleanup.
Worker closed; no paid Cursor retry or new terminal window.

## Live Evidence

Dispatched ONE read-only run with `reclaim=false,target_free_gib=25`:
[42164927435](https://github.com/Eye-Studio/air/actions/runs/42164927435).
Actual SUCCESS, job127719061442. Dry run removed0tags; found97frontend and
47world-data eligible tags. End root availability20,681,416KiB. No volume/data
mutation occurred in this read-only inspection.

After inspecting that result, dispatched ONE scoped25GiB reclaim:
[42165139676](https://github.com/Eye-Studio/air/actions/runs/42165139676),
job127719750864, SUCCESS. Removed7old local frontend tags,0world-data tags.
Actual root availability20,746,248->26,265,232KiB, approximately25.05GiB at end.
The observed filesystem delta is NOT measured Docker-unique bytes. Full selected
target/untagged/deleted/root lines: `docs/evidence/runner-buffered-headroom-20261106/reclaim.log`.
No broader cleanup/repeated reclaim was dispatched.

Only after the measured target passed, requested ONE failed-jobs rerun of the
ORIGINALd9d393548 deployment:
[42164373407/attempt2](https://github.com/Eye-Studio/air/actions/runs/42164373407/attempts/2).
Build-push job127720244784 started; world-data-check127720246736 skipped normally.
Actual attempt2 SUCCESS: build-push127720244784 and deploy127721283468 both
completed successfully. Original20GiB pre-build gate passed at26,262,428KiB.
Logs prove terrain, imagery, imagery-lod and imagery-detail preparation CACHED;
both images pushed. This is geographic preparation cache, NOT GPU shader cache.

Coordinator independently ran:

```text
node tools/verify-web-release.mjs https://airengine.tech/ d9d393548d0c8abd0d8241f35cf96f10a77dda0c
```

PASS: exact revision/HTML references/five bundles/four UI assets. BuiltAt
2026-11-06T04:57:51.147Z; app.c8903841a2.js1817847B,
character.e339d0eda0.js1026663B. Full receipt and selected build lines retained
beside the reclaim log. This release does NOT activate the rejected domain path.

ONE independent read-only POST-deployment inspection:
[42165813853](https://github.com/Eye-Studio/air/actions/runs/42165813853),
job127721925967 SUCCESS. At05:00:50UTC root availability25,726,864KiB (about
24.53GiB), with about4.53GiB above the unchanged build gate; inodes21%used.
This replaces the earlier UNKNOWN post-build space. Pre-build-to-post-deployment
availability decreased535,564KiB; that is observed filesystem activity, not
measured unique image growth. Selected raw lines retained as `post-deployment.log`.
All owned jobs/test/worker handles are terminal; no automatic retries/cleanup.

## Limits

A25GiB target gives a5GiB buffer relative to the minimum, not unlimited disk
capacity or proof of future cache/build growth. Record observed post-build space
and exact public release after a successful build. Do not infer unique freed
bytes from tag counts or nominal image sizes. GPU performance and shader startup
are separate unresolved requirements; no new rendering feature is activated.
