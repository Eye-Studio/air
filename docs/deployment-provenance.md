# Deployment Provenance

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

Only hashed app/character/CSS bundles receive immutable annual caching. Stable
asset, WASM and module paths require revalidation; HTML and provenance are no-store.
Old responses already cached as immutable may require a one-time cache clear;
the new headers cannot retroactively invalidate them.

2026-10-03 inspection: HEAD3429964 still has only three scene cards, while the
dirty local index includes Lake and glass-liquid. Local HTTPS4173 serves the dirty
build, not the GitHub artifact. Deploy notifications on each main push were
therefore not evidence that the unfinished local game was released. Public
stand URL and authenticated workflow status were unavailable during inspection.

Validation: build-provenance.test.mjs covers metadata, Docker provenance,
workflow SHA propagation/check order and cache policy. npm run build and a
local HTTPS manifest fetch succeeded. Docker daemon was unavailable, so nginx
runtime syntax/container deployment verification remain outstanding.
