# Public Planetary Checkpoint d26731c4

## Delivery Evidence

Normal Deploy40608280707 on exact
d26731c4f6ffe117ba31d804d84b4f64034a751f TERMINATED SUCCESS.
Build122553176519 and deploy122583625775 both completed successfully on
fsaint-vps-2. Earlier failed40607616748 was not rerun. No manual Telegram
messages, repeated deployment or runner intervention was used.

Actual trusted HTTPS `verify-web-release.mjs` accepts airengine.tech revision,
HTML references, bundles and declared UI assets. Served builtAt01:49:01.648Z,
app0ac9232a8a/modulefede14f7af/stylesbe87a848e6, landingd91d546fd2/00c6d53919.
Actual build-info was separately saved after checking its exact revision.
This confirms delivery, not ordinary public GPU rendering or final quality.

The successful CI public verification step executed all six checked-in tools:
web, ETOPO, BMNG, BMNG pyramid, WorldCover service --prepare, point service
--prepare. Its actual output includes verified WorldCover imagery/12/4952/779,
473961B/SHAbee62962e8c95806f4bd4f6ca7895b424813526c8b5552d4b19072fc6b8ad1fc,
and point terrain/16/2880/1072,1052676B/pinned SHA
c1b04e59d94e415522aac4d77ca150934c57545964c1cb0ffbe1d1d1d8a5c3b1.
Both coordinator non-preparing HTTPS probes also returned status ready. No
second source cook was initiated merely to record evidence.

Evidence: `docs/evidence/planet-terrain-release-d26731c4-2026-10-28/` contains
actual served build-info, extracted CI probe receipts and selected geodata
build lines. Full private job logs remain ignored in .air-agents, not committed.

## Build Cost And Next Release

Actual frontend build stages show BMNG preparation2713.5s and its LOD pyramid
2347.2s; ETOPO474.2s partly overlaps them. This was expensive geodata work,
not shader-driver compilation. Do not infer a hang from elapsed time alone.
The build uses the self-hosted Docker daemon cache; no registry cache exporter
is configured. Actual reuse on the next job must be checked, not assumed.

Compared d26731c4 to parent-hierarchy candidate0eb925b0: Dockerfile,
package/lock and all BMNG source/cooker/pyramid preparation inputs are unchanged.
Do not invalidate those stages just to ship browser acquisition changes. A
future durable cache redesign must account for bootstrap cost and persistent
assets, rather than forcing another cold cook immediately before a release.

One browser attempt to read live job logs showed logged-out GitHub404. This was
not a failed build, and no credentials were injected. Completed authenticated
API logs became available normally; the original job was preserved to success.
Runner6 later reported offline/idle after both jobs completed, not a reason to
rerun or change the successful workflow. Honor the user's request to wait for
runner availability on subsequent work rather than inventing SSH access.

## Scope Boundary

This public revision includes the earlier terrain-aware view/mip/ordinary
regional-photo checkpoint and Docker import fix. It does NOT contain later
shared progressive acquisition, compositor scheduler, new parent hierarchy or
layer-membership key changes. Those belong to the workbranch successor.
Public ordinary GPU startup/image/FPS, whole-planet final coverage/quality,
native planetary integration and the full original goal remain OPEN.
