# Public Experimental Release

Public https://airengine.tech/ now serves
671134b227ed68531edd27f99605882254d89c94, built2026-10-04T04:56:56.960Z.
Bundles: app.27815b8ad5.js, character.a0fbd1b111.js, styles.1eb65c50da.css.
Deploy Actions37178419075 completed successfully. Independent verification:
`node tools/verify-web-release.mjs https://airengine.tech/ 671134b227ed68531edd27f99605882254d89c94`.
It checks trusted HTTPS, revision, HTML references and downloaded bundle hashes,
not GPU rendering. Actual public browser Glass separately ran beyond52simulation
seconds with no observed console errors; image
`.air-agents/public-glass-671134b-20261004.png`. The SAME existing IAB tab was used.

## Source And Checks

Feature commit4399df0 selects the independently built candidatev11 web sources
and bounded assets, not unrelated native WIP or global offline DEM. All272
selected objects match the release. Independent npmci, fresh release WASM and
web build passed. Exact candidate Glass and Lake/Jolt DEM start with inspected
images; water/glints remain visibly aliased. Full1248JS tests pass, plus7focused
deployment/provenance tests after the notification fix. Shared density shader
passes14Vulkan numerical/rollback fixtures and actual browser positive/short-
binding negative controls. See docs/glass-browser-publication.md.

## Deployment Failure Policy

First release run37178204150 failed before Docker because an optional Telegram
request timed out after130882ms (curl28). Follow-up671134b makes all seven
Telegram steps best-effort and bounds connect/total times to10/20seconds.
Docker build, container revision and public HTTPS verification remain blocking.
Regression: tests/deployment-notifications.test.mjs.

## Limits

This closes the stale public-source mismatch, not the full project goal.
Glass pouring, conserved visible volume, puddles, physical tension and matched
performance remain unaccepted. Lake AA, caustics/storm, native parity, full
geographic LOD and audible/native sound gates are still open. HUD submit FPS
is RAF cadence, not measured GPU throughput. Do not claim all water is finished.
