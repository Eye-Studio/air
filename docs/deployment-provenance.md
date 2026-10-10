# Deployment Provenance

## Performance Release (2026-10-10, Latest)

Actual public6a88b617bc546c4393a5c52dde38b7ffe85ca0e6, built07:10:05.637Z,
app5fe20a3638/character6a82b09488/styles1eb65c50da. Actions38033450128 SUCCESS;
independent trusted HTTPS manifest/HTML/downloaded bundle bytes PASS. No
Telegram diagnostics. See docs/performance-release-delivery-2026-10-10.md for
the exact three-shader boundary, cached WASM caveat and browser acceptance.
Older revisions below are historical; do not describe them as current public.

## Current verified release, 2026-10-04

See `docs/web-release-current-2026-10-04.md` for the scoped current-source
shipment. Public HTTPS serves7e0151644aeec241d9799858ef235a10172a2c97,
built2026-10-04T16:07:34.114Z. Actions37215564110 succeeded; independent
trusted HTTPS checks confirm HTML/bundle bytes, and the existing application
tab ran public Glass beyond83simulation seconds with no observed console errors.
This closes source staleness, not unfinished liquid quality or platform parity.
Local dirty HEAD/index were deliberately preserved rather than reset to remote.

GitHub deployment builds only the pushed main revision. Local dirty/untracked
game, renderer and asset changes do not enter the Docker image. Numerical water
probe commits do not imply delivery of a water scene. Never report otherwise.

Automatic main deployment is filtered to Docker web-build inputs and deployment
configuration. Docs, skills, tests, native-only code and worker request files do
not trigger it. Shared shaders and engine changes still do: they can affect the
playable runtime. workflow_dispatch remains available for an explicit rebuild.
The build-provenance test checks local Docker COPY inputs against this filter;
update both when introducing a new production input. This filter reduces empty
releases, but does not publish uncommitted features or prove public-stand parity.

Every successful production build writes `/build-info.json`: full Git revision,
local dirty flag, UTC build time and content-hashed bundle names. Docker receives
the exact workflow SHA via AIR_BUILD_REVISION because .git is excluded from its
context. Local builds inspect Git and explicitly expose dirty worktrees.

The workflow verifies the manifest from the running frontend container before
reporting deployment success. This is an origin-container check, not a reverse
proxy/CDN or browser rendering check. Compare the public URL's manifest with the
expected SHA separately. A missing manifest identifies a pre-provenance build.

The deploy job now also runs the trusted-HTTPS release checker against
`https://PROJECT_AIR_DOMAIN/` before sending the successful Telegram notification.
Missing domain, stale public revision, stale HTML, invalid TLS, or mismatched
bundle bytes fail the deployment job even when the container itself is healthy.
The domain variable is a hostname (optionally including a port), not a full URL.
This gate does not publish unfinished working-tree changes or prove browser
GPU startup.

Only hashed app/character/CSS bundles receive immutable annual caching. Stable
asset, WASM and module paths require revalidation; HTML and provenance are no-store.
Old responses already cached as immutable may require a one-time cache clear;
the new headers cannot retroactively invalidate them.

## Public Stand Verification

Run `node tools/verify-web-release.mjs https://<stand>/ <full-expected-sha>`
after a deployment. The checker requires trusted HTTPS, rejects redirects and
dirty/stale manifests, verifies that HTML references the declared bundles, and
checks each downloaded bundle against its SHA-256 filename. Responses have
bounded sizes and timeouts. It also supports a deployment under a path prefix.
There is no TLS bypass option. This verifies delivered files, not WebGPU startup,
scene correctness or frame time; those still require browser runtime evidence.
Tests include stale HTML, mismatched bytes, missing files and malformed metadata.

2026-10-03 inspection: HEAD3429964 still has only three scene cards, while the
dirty local index includes Lake and glass-liquid. Local HTTPS4173 serves the dirty
build, not the GitHub artifact. Deploy notifications on each main push were
therefore not evidence that the unfinished local game was released. Public
stand URL and authenticated workflow status were unavailable during inspection.

Validation: build-provenance.test.mjs covers metadata, Docker provenance,
workflow SHA propagation/check order and cache policy. npm run build and a
local HTTPS manifest fetch succeeded. Docker daemon was unavailable, so nginx
runtime syntax/container deployment verification remain outstanding.
