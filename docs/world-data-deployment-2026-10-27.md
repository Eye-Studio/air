# World Data Service Deployment

## Current Scope

Previous goal turn was PROGRESS: persistent admission and complete immutable
publication executed locally, with source/tests committed. This step packages
that service for the public host; it does not complete fine global DEM, native
consumption, planetary quality, performance or the full engine/game goal.

`Dockerfile.world-data` is a separate Node22 image with a small locked runtime
package (geotiff3.0.5/pngjs7.0.0;11production dependencies). No renderer/assets
or Rust build are needed. Only exact source dependencies are copied. It runs
as node, healthchecks its data-only listener, and owns `/data/world-detail`.
`tools/world-data-server.mjs` requires an explicit readable/writable permanent
root, bounds HTTP connections/timeouts, serves health/data only, and disposes
the preparation store on listener close. It uses the existing admission policy.

Compose adds one world-data container: no published port, read-only rootfs,
768MiB/1CPU/64pids, dropped capabilities, no-new-privileges, persistent named
`${GHCR_REPO}-world-detail` volume. Frontend depends on data health. Do not scale
writers or share this volume with an independent cooker: admission remains a
single-writer contract, not an interprocess lease/OS quota. Never use down -v
or treat this real geographic volume as disposable. Existing assets survive
image replacement; permanent data is not baked into the changing frontend.

Nginx proxies the versioned data namespace only through the existing HTTPS
frontend. Docker internal DNS resolves at request time, avoiding a build-time
upstream dependency. Per-IP2requests/s +16burst and method/body/timeout bounds
supplement the service's global preparation policy. Ordinary static routes are
unchanged. Actual container/proxy behavior must be tested, not inferred from
the source or compose parsing.

## Deployment Gates

The normal Deploy workflow now builds/pushes both images before SSH deployment.
`tools/verify-world-data-release.mjs` joins the public HTTPS success gate:
default HEAD does not prepare; explicit --prepare polls one stable Moscow
address, validates the service marker, exact bounded metadata, fixed PNG path,
SHA, signature,512dimensions and CRC. Dimensions are checked BEFORE allocation.
It rejects redirects/TLS weakening and has bounded request/poll deadlines.
This is a plumbing/data-integrity probe, not a global photograph oracle/GPU test.

Manual workflow input world_data_only runs an isolated container/proxy QA job
instead of build/deploy/Telegram. It builds the small image, checks non-root
hard-link writes, health, actual Nginx route and fake marker persistence after
restart. Cleanup names only that job's containers/network/fake-data volume.
It does not fetch or delete real geodata and does not alter the production
volume. The temporary QA image tag is removed after use. No extra bot cards.

Production import-closure tests now include the sidecar Docker CMD and worker
module URLs. Exact host/tool inputs trigger deployment; probes/agents outside
the closure still do not. Runtime package audit reports zero vulnerabilities.

## Evidence Before Runner

Cursor verifier6b4a3c76 timed out181.09s with two draft files, not a completed
worker result. Coordinator reviewed/integrated them, added pre-decode IHDR
allocation guards and pending identity checks, ran the tests; no paid retry.
Full Node1850PASS/15skip/1865total35.124s. The first full run correctly exposed
the old frontend-only Docker closure expectation; expanded it to both actual
production entrypoints, preserving the non-release-tool exclusion invariant.

Actual Docker Compose parsing reports two services, no data host ports,
read-only rootfs,805306368B data memory limit, stable air-world-detail volume,
and healthy dependency. Local Docker daemon remains unavailable, so this is
NOT container execution. Node data listener tests use real loopback HTTP and
prove health/non-mutation, routing,404marker and redaction/startup validation.

Sole local HTTPS server replaced25396->21684 to load the service marker. Actual
verifier --prepare on trusted localhost returned ready imagery/12/4952/779,
473961B/SHAbee62962e8c95806f4bd4f6ca7895b424813526c8b5552d4b19072fc6b8ad1fc.
This reuses permanent bytes; no browser/native restart or new GPU compilation.
Frontend remains cleand5ebab5. Runner execution/public promotion follow below.

## Actual Linux Container Acceptance

Source94a0570a pushed to work branch. Dispatched the EXISTING Deploy workflow
once with world_data_only=true; exact run40464478207, job122056502981 on
fsaint-vps-2 completed SUCCESS. Build-push and deploy were SKIPPED, so no main
promotion, public change or Telegram deployment card. Do not rerun this success.

Actual logs show minimal image npm-ci/build, non-root hard-link write assertion,
healthy data container, real nginx -t success and an actual request through
the proxy returning the data-only404marker. The fake marker survived container
restart. Cleanup output confirms both named containers, the fake-data volume,
network and QA image tag removed; no geographic data volume was touched.
Run: https://github.com/Eye-Studio/air/actions/runs/40464478207

Two additional focused verifier controls now pass: oversized IHDR is rejected
before decoder allocation, and pending/unresponsive fetches cannot escape the
deadline. Verifier focused7PASS; earlier full1850PASS15skip remains the full
suite evidence for production source (the later changes are tests only).

Public deployment remains OPEN. Next is a source/release-scope audit and clean
frontend/host provenance before normal main promotion; this isolated QA is NOT
public availability or whole-planet/native/quality/FPS acceptance. Admission
defer/retry UX and finer shared DEM remain required by the original full goal.

## Public Acceptance

Normal main releasea80c8b4dc208c7f237e1919ac35e8938a92c3491 completed SUCCESS:
run40466452787, build122062912689, deploy122094564369. Do not restart it or send
extra Telegram cards. Reverified actual public HTTPS locally with
`node tools/verify-web-release.mjs https://airengine.tech/ a80c8b4dc208c7f237e1919ac35e8938a92c3491`:
exact revision, landing/game references, all declared bundles/UI asset bytes
and SHA accepted. Public app.789cd6b2c3.js/character.848330df2d.js,
builtAt2026-10-27T08:45:18.714Z. No certificate bypass.

`verify-world-data-release.mjs https://airengine.tech/` returns ready. Actual
`--prepare` returns ready imagery/12/4952/779,473961B, pinned SHA
bee62962e8c95806f4bd4f6ca7895b424813526c8b5552d4b19072fc6b8ad1fc. Public service
and prepared bytes are now accepted, superseding the pending status above.
This is not ordinary public GPU quality/FPS, native parity or global fine DEM
acceptance; broader source coverage and admission defer/retry UX remain open.

Ordinary public browser acceptance: same reused Chrome tab at Tokyo35.68/
139.76,4500m displays city/river photos from four automatically acquiredLOD11
WorldCover layers, on the planet itself. Jolt active/waits0, atmosphere ready,
no current application errors. Saved actual image/visible state in
docs/evidence/world-data-public-2026-10-27/. Reflections were compiling at
capture and core cold compilation exceeded55s. Automated cadence near1Hz:
NOT a foreground FPS result or completed loading/performance requirement.
