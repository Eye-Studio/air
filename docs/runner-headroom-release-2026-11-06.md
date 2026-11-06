# Publication Recovered After Headroom Failure

Successor: `docs/runner-buffered-headroom-2026-11-06.md`. Manual recovery now
targets25GiB by default with all previous protections. Actual d9d393548 attempt2
published; independent post-deployment availability24.53GiB/4.53GiB buffer and
exact public HTTPS verified. The54MiB/unknown-post-build risk below is historical,
not the current measurement. Finite capacity/future growth remain limits.

## Cause And Current Space

Expected runtime `f830af0c91109fa533b64252032d409a52f9d144` did trigger
[Deploy42153691529](https://github.com/Eye-Studio/air/actions/runs/42153691529).
Attempt1 failed at `Check runner disk headroom` in job127682706359, before image
build/push; deployment was skipped. Public HTTPS still reported53394b1bb. This
was a runner-storage gate, not shader compilation, trigger filtering or CDN lag.

One existing image-retention dry run, `reclaim=false`, succeeded:
[42159482391/job127701466670](https://github.com/Eye-Studio/air/actions/runs/42159482391/job/127701466670).
Root had20730316KiB available, below20971520KiB/20GiB by241204KiB. The bounded
scan found98frontend+46world-data eligible old local tags; it removed0. Counts
and nominal image sizes do not prove unique/reclaimable bytes.

After coordinator review of the existing workflow guards, ONE scoped reclaim
succeeded: [42160008874/job127703180401](https://github.com/Eye-Studio/air/actions/runs/42160008874/job/127703180401).
It removed only local frontend tag `ba1c76106f219fd14237ea07c3d0ceae0baeb23a`.
Observed root availability changed20720580->21039624KiB. This is an observed
filesystem delta, not measured Docker-unique bytes. No wider cleanup occurred.

The workflow requires expected hostname/runner directory/default Docker context,
refuses a matching active build, selects only the two local Air repositories,
40-hex tags older48h, excludes ALL container-referenced image IDs, keeps ten
newest tags per repository, uses no force and removes at most40tags. It stops
once20GiB is available. It does NOT remove containers, volumes, permanent data,
source assets, unrelated repositories or remote GHCR versions.

## Actual Publication

Only after the20GiB gate passed, reran failed jobs of the ORIGINAL run once:
[42153691529/attempt2](https://github.com/Eye-Studio/air/actions/runs/42153691529/attempts/2).
No fresh deployment SHA or duplicate diagnostic/Telegram test message was used.
Build-push127705272346 passed the gate and pushed both images with observed cache
hits; deploy127706431792 succeeded, including its HTTPS verifier.

Coordinator independently ran:

```text
node tools/verify-web-release.mjs https://airengine.tech/ f830af0c91109fa533b64252032d409a52f9d144
```

PASS: exact runtime revision, HTML references, five bundles and four UI assets.
BuiltAt2026-11-06T04:10:51.707Z; app.0ada46ce6b.js1817897B,
character.e339d0eda0.js1026663B, styles.be87a848e6.css10239B.
Complete HTTPS receipt: `docs/evidence/point-fine-domain-gpu-20261106/public-release.json`.
This publishes the OFF-by-default preparation foundation, not the later QA code
or a new active optimization. It is not browser GPU/image/FPS acceptance.

## Remaining Risk

Recurrence now CONFIRMED, not hypothetical: shader-path QA commitd9d393548
triggered [Deploy42164373407](https://github.com/Eye-Studio/air/actions/runs/42164373407).
It is terminal FAILURE at `Check runner disk headroom`, build-push127717269664
step5. World-data-check127717271246 and deploy127717350472 are SKIPPED.
No new image/game deployment occurred. This is not a shader compile failure.
The coordinator inspected run/jobs read-only; did not repeat cleanup or rerun.
Any next recovery needs fresh root usage and a bounded protected-headroom policy,
not another barely-over20GiB reclaim or lowering the safety gate. This commit
only extends an OFF/unregistered QA source; it is not a new performance release.
Independent public HTTPS verifier was repeated after this failure: exactf830,
all five bundles and four UI assets still PASS. No new GPU/FPS evidence implied.

Pre-build root availability was21027044KiB, only54.2MiB above the gate.
Post-build free space was NOT measured. Recurrence is NOT resolved: another
release may again fall below the threshold. Do not repeatedly dispatch the same
recovery without fresh measurements, lower the build gate, or broaden pruning
to compensate. A future bounded retention/headroom policy needs actual current
space and protected-rollback/cache tradeoff review.

One Codex worker performed the scoped API/maintenance/deployment operations;
coordinator reviewed predicates/authorized the one reclaim and rerun, then made
the independent public check. Existing authentication stayed in memory; no
credentials were logged, exported or installed. No runner/security/proxy/driver
configuration change. Job handles are terminal; full product goal remains active.
