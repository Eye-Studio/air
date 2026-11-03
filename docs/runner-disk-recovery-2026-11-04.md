# Runner Disk Exhaustion During Temporal Fix Publication

## Failure Evidence

Deploy 41733594701 for ee4d24172c3df7fb327e6b5543b1e8d99139e099 failed on
fsaint-vps-2 during frontend image build. The job's check annotation reports
`System.IO.IOException: No space left on device` while writing
`/opt/actions-runner/_diag/Worker_20261103-224552-utc.log`. The worker terminated
before normal step completion, leaving misleading in-progress step metadata.
Deploy was skipped; this is not shader compilation failure or public delivery.
The failed job log endpoint returned 404, but its check annotation was available.

There is no local SSH private key. The existing deployment SSH identity can be
used by a manual GitHub-hosted job, independent of the disk-full self-hosted
runner. No credential is exported or printed and no new credential is installed.

## Actual Read-Only Diagnostics

`.github/workflows/runner-diagnostics.yml` is manual-only and uses the existing
SSH_HOST/SSH_USER/SSH_PORT/SSH_KEY contract. Runs do not deploy or send Telegram
test cards. Initial run41734503666 reached the host and measured disk, then its
30-second Docker-wide accounting timed out. Revised run41734875508 passed,
but generic image listing also exceeded its bound. Neither timeout restarted a
container or established that Docker itself had crashed.

Scoped run41735270126 passed: hostname fsaint-vps-2, root206375236 KiB total,
192239560 KiB used,3633888 KiB available,99%; inode usage22%. Runner work2.0G,
diagnostics71M; /var/lib/docker5.4G, including buildkit2.5G. Docker's directory
total does not account for all root usage; do not equate it with full image or
containerd storage. No orphaned Air docker-build or Runner.Worker appeared in
the bounded process snapshot. This does not prohibit future builds starting.

Current air-frontend/air-world-data containers still run3abd25272; world-data is
healthy. Air-filtered image listing completes and returns232 tags, including
3.8GB nominal frontend images and344MB world-data images. Nominal image sizes
are not unique/reclaimable byte counts. Do not multiply them or delete all tags.

## Recovery Contract

`.github/workflows/runner-cache-recovery.yml` is manual, inspect-only by default.
It runs on GitHub-hosted Ubuntu through the same SSH identity. Reclaim requires
an explicit boolean input, exact expected hostname, runner directory, default
Docker context and no matching active `docker build` process. Inspection must
complete before pruning. It selects only old Air build-step records matching
`/app/dist/assets/world/terrain/global/tiles-60s`, unused48h, inuse=false and
shared=false. The same selectors apply to inspection and prune. This is not an
image/container/volume/system prune; prepared data and running services are not
maintenance targets. It refuses deployment retry acceptance below20GiB free.

Selector semantics and shared-record limitations:
[Docker buildx prune](https://docs.docker.com/reference/cli/docker/buildx/prune/),
[Docker buildx du](https://docs.docker.com/reference/cli/docker/buildx/du/).
Build-cache deletion may slow later rebuilds; that cost is distinct from freeing
unique bytes. This is scoped recovery, not a universal server retention policy.

Four source-contract tests pass. They do not prove remote recovery, free disk,
runner health, image build, public publication or foreground game performance.
First recovery41735889353 failed closed during inspection: the installed
BuildKit filter parser treated the unquoted path's slashes as regex delimiters.
No pruning executed. The selector now quotes its regex value inside the single
shell argument; the scope/age/shared/inuse predicates are unchanged. Read the
corrected run's actual outcome before retrying deploy. No rerun of the failed
deployment has been requested yet.

## Actual Recovery

Quoted-filter run41736188062 parsed successfully, inspected zero matching records,
reclaimed0B and correctly failed the20GiB gate. No broader cache prune followed.

The manual `.github/workflows/air-image-retention.yml` instead limits removal to
local `ghcr.io/eye-studio/air-frontend` and `air-world-data` release tags, matching
40-hex revisions, older48h. It keeps ten newest tags in each repository, skips
all image IDs referenced by ANY existing container, removes no more than40tags
and never passes force to Docker. It stops when free disk reaches20GiB. The
remote registry, volumes, containers and unrelated image repositories are not
targets. Future rollback to removed local versions requires a GHCR pull.

Actual run41736648670/job126267456369 SUCCESS:33old frontend tags removed.
Final root filesystem206375236KiB total,171767164used,24106284available,88%.
That is about23GiB free, not the sum of nominal image sizes. Removal stopped
before its40-tag bound. This is authoritative recovery/free-space evidence,
not publication or a claim that long-term disk growth is solved.

Deploy now has an early fail-closed20GiB guard for workspace, RUNNER_TEMP and
existing Docker/containerd directories, before image builds. It does not delete
anything automatically. It cannot prevent unrelated host writes or guarantee
all future builds fit; manual scoped retention remains explicit.18focused
notification/provenance/maintenance source tests pass. A new normal push-triggered
release should exercise this guard; do not rerun the old failed revision as well.

Replacement normal Deploy41736900566 for39936108ea619e505b44fd0b0a33590a9a2f9c85
is confirmed in progress on fsaint-vps-2 at frontend build. The original failed
run was not rerun. Publication still requires that run's success and exact public
HTTPS verification. Filtered actual retention log is retained under
`docs/evidence/runner-disk-2026-11-04/retention-41736648670.log`.

## Publication Verified

Replacement41736900566 SUCCESS: build-push and deploy completed; isolated
world-data-check was intentionally skipped for a non-data release. Independent
trusted HTTPS verification confirms exact39936108ea619e505b44fd0b0a33590a9a2f9c85,
clean manifest built2026-11-03T23:12:06.410Z, app757da64f35/character e6e204e115/
stylesbe87a848e6, landing d91d546fd2/00c6d53919 and four UI asset hashes.
Actual existing Chrome4/tab1570324723 displays the published menu, loads those
script URLs and records zero console errors. This verifies delivery/menu, not
public game FPS or all-scene image quality. Browser proof and raw release/job
receipts are retained in `docs/evidence/runner-disk-2026-11-04/`.

Normal local HTTPS4173 now serves the same verified public bytes, replacing3abd.
All12release files were fetched and validated before publication; immutable
collisions and linked destinations were refused. Prior three entrypoints were
backed up at `.local-before-public-39936108-20261104/`. Hashed assets published
before entrypoints; independent local HTTPS verifier passes the exact revision
and content hashes. ROOT source/geodata, existing QA slots and server16564 were
not changed. No extra Telegram network-test message or duplicate deploy rerun.

The temporal shader correction is delivered; the full engine/game goal remains
active. Frame generation, geometric LOD, foreground FPS, night/character quality
and other existing open acceptance gates are not completed by this recovery.
