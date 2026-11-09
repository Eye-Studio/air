# Forest Shadow Selected Release

## Scope

Main-based selection starts at209d8393f (published runtimefa911a417). Sources
are the reviewed forest changes from8f73c61d8/afa481a80/99fa2e7bb/19136507e and
c9bafc2c4, with narrow manual host adapters for the older main renderer. No
existing ray-* shader, optics, indirect research, native implementation or
unrelated scene code is copied wholesale from the research branch.

Included:1088tall bare slightly curved trees,2500grass tufts, shared rendered/
Jolt microterrain, local interest/exterior-ground support, denser graded solar
fog, actual indexed mesh Sun shadows and late-only canonical planetary
atmospheric camera-leg transport. Ground and foliage use the same map; fog
solar midpoints query it, ambient is untouched. Compare Sun-off/on order is
independent. Other scenes do not prepare these forest-only passes.

Canonical sources remain shared modules. Native host activation of these
features is NOT included by this browser release. See original method docs:
forest-ground-2026-11-09.md, forest-dry-solar-2026-11-09.md,
static-sun-shadow-integration-2026-11-09.md and late-raster-atmosphere-2026-11-09.md.

## Verification

Actual SELECTED-checkout D3D12 receipts in
`docs/evidence/forest-shadow-selected-20261109/`, authenticated by tests:

-16384ground-only receivers lit;2936blocked/10477lit with real tree geometry;
  66CPU triangle witnesses with0hard mismatches. Map-only warm median.65536ms,
  NOT renderer FPS. Actual rigid and separate fog-only controls pass/errors0.
-Odd right-eye61x7 atmosphere view changes217late pixels and leaves807ordinary/
  other-eye/workgroup-border pixels poison. Disabled atmosphere is identity,
  alpha preserved, errors0. Canonical integration, no whole-image double fog.
-Full Node3336tests:3296pass/40opt-in skips/0fail,101.4s, concurrency4.
-Source pass assembly check passes. Runtime tests include actual Jolt forest
  ground contacts and continuous entry/exit across authored terrain coverage.
-Independent selected-host review found no new actionable defects after fixes.

These checks do NOT prove ordinary browser image/console/whole-frame FPS,
photorealistic trees, native parity, analytic surface sky irradiance, cloud
camera transport, multiple scattering or fog-extinguished lens ghosts. Those
remain required goal gates, not silently completed by this release.

## Delivery

Selection78ccf3c66 built clean in150.5s, then Deploy42640082757 succeeded. Its
first publication exposed a receiver lexical-scope issue missed by the
extracted-method harness; do NOT call78cc browser-accepted. See
forest-shadow-scope-fix-2026-11-09.md for reproduction and the coverage repair.

Corrected runtime9b49fbcd4bff915953b4050e5dbe6638466c3957 is now published.
Deploy42643763954 SUCCESS: build129251387344 and deploy129253486819 succeeded;
world-data-check skipped as an unchanged-data job. No manual repeat workflow or
Telegram network-test was run. Separate exact trusted public verification
checks revision, landing/game HTML references, content-hashed bundles and all
declared UI asset bytes. Public app.96a787efb1.js / character.c3f7cd2e10.js,
built2026-11-09T15:23:46.159Z. This is delivery evidence, NOT normal browser GPU,
image or FPS acceptance. Full goal remains active.

Hotfix full Node3337tests:3297pass/40skip/0fail; focused forest/scope58pass.
Exact clean local build189.4s, dirty=false: app.2bd6b68b0b.js /
character.c3f7cd2e10.js. HTTPS4173 serves this same revision; Node verification
uses Windows CA trust (`node --use-system-ca`), never disabled TLS validation.
Local and public app hashes differ because the obfuscator is nondeterministic;
each independently matches its own declared content hash and exact revision.
Only generated bundles/HTML/manifest were switched locally; old bundles and
the existing trusted server/certificate were retained. The tracked assets/pkg/
compute source diff against the previous local source checkpoint was empty.

Rounded-bark trees and night-lighting changes remain separate root candidates;
this runtime still uses the original six-sided dry-tree mesh. In particular,
per-fragment tree shadow reception and medium-aware incident light on the
astronaut remain OPEN; a shadowed ground/fog image is not proof of either.
