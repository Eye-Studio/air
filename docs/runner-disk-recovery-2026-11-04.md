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
