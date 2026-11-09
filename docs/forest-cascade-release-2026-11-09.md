# Forest Cascade Release

Runtime `2ec0d4d0298d35cb29f33e40fe4d0903d5739e2f` committed/pushed to main and
codex/forest-shadow-release-20261109. Deploy42679838077 **SUCCESS**, build-push
job129371089636 and deploy job129373209840 on fsaint-vps-2. Previous grass
ad1184 pre-job failures were NOT retried again; this is a new accepted runtime.
The external runner condition changed: both real jobs actually executed.

Independent trusted public HTTPS verification confirms exact revision, landing
and game HTML references, bundle contents and all declared UI bytes:
`.air-agents/forest-cascade-public-verification-20261109.json`.
Public app.2f910f161d.js /character.14ee48c9a1.js. Local HTTPS4173 serves the same
clean revision, app.d80e8e19a4.js /same character, build173.0s/dirtyfalse:
`.air-agents/forest-cascade-local-verification-20261109.json`.
Different app obfuscation hashes are expected, each checked against its own
declared SHA. No certificate/server restart or deletion of old bundles.
Retained generated receipts (not only temporary local logs):
`docs/evidence/forest-cascade-release-20261109/{public,local,deploy}.json`.

Actual build log: terrain15, imagery19, imagery-lod22 and imagery-detail26
RUN stages all CACHED. Frontend prebuild also revalidated/reused ETOPO/BMNG;
frontend tool build86.2s. This is DATA preparation reuse, not a browser GPU
shader cache, client FPS or protection from future runner cache eviction.

## Delivered And Verified

Dense near-camera grass plus shared real near/far tree shadow maps for rigid
surfaces, grass, character reception and fog solar scattering. Source paths,
packet/lifecycle invariants, grouped component timing and actual GPU artifacts:
`forest-grass-integration-2026-11-09.md` and
`forest-cascade-integration-2026-11-09.md`.

Root final6157tests/6119PASS/38skip/0fail; selected3392PASS/40skip/0fail. Default
assembly PASS; offline Cargo12.88s/59existing warnings. Actual root AND selected
forest/character-owner GPU controls pass,126binary controls identical. These
gates are separate from ordinary browser gameplay images/console/FPS.

## Still Open

Whole-game frame-time/FPS, ordinary moving astronaut/browser quality and native
cascade/grass integration remain unaccepted. Only ground/tree geometry enters
the static cascade maps; this does not add animated character casting to late
rigid receivers. Physical finite-Sun softness and genuine occluded atmospheric/
fog incident surface irradiance are not solved by PCF or camera fog composition.
The complete original platform-parity goal remains ACTIVE/incomplete.

Delivery gate is CLOSED for this runtime: do not redeploy the same revision or
repeat successful Telegram/network checks. Next publication requires a new
coherent verified runtime change, not another test of this successful release.
