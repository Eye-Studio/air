# Browser Rocket Is Not The Frozen Fixture

Read-only bounded source audit of selected main checkout atfd0506c44. This is
not a live user packet, browser image, performance capture or established3FPS
cause. Source paths below refer to that revision; recheck before relying on them.

## Confirmed Differences

- `env/browser/app.js:1716` chooses relief policy from the actual loaded packet.
  `env/browser/relief-source-policy.mjs:33` and
  `engine/terrain/relief-source-capability.mjs:157` can admit regional-v1,
  single-point-v3, point-pair-v3-v4, or full fallback. The authored QA explicitly
  starts single-point-v3/adaptive. Neither a full fallback nor a v3 match has been
  captured for the user's slow browser.
- `env/browser/app.js:1640` renders floor(innerWidth/pixelScale) by
  floor(innerHeight/pixelScale). Default pixelScale2 is authored at
  `index.html:531`. This path does NOT multiply DPR. QA fixes512x320. Do not blame
  an assumed DPR multiplier or claim equal pixel count without actual dimensions.
- Browser per-frame work includes Rocket/player physics, terrain/chunk residency,
  camera relief and imagery: app.js2255/2410/2652. At1070 Rocket disables actor
  relief migration, not camera relief/imagery. Requests need not publish every
  frame; their presence alone does NOT prove recurring uploads or a bottleneck.
- `index.html:491` defaults to ray tracing, not path tracing. Actual selection
  remains unknown. QA prepares no indirect/glossy initially. The raw fixture's
  frame[63] does not independently determine the final solver because
  `tools/helpers/rocket-rhi-frame-input.mjs` spreads scene.framePacket.
- QA camera in `tools/helpers/rocket-pad-profile-fixture.mjs:13` is authored,
  stationary and submitted through serial GPU-fenced frames. Browser follows RAF,
  world/streaming and user-controlled/follow cameras (`app.js:3844`).

## Required Attribution

To qualify a3FPS fix, retain actual render dimensions/pixelScale, solver and
feature settings, loaded field schema + selected source cohort, current camera,
CPU world/residency/character/publication costs, GPU passes and RAF interval.
Frozen field controls do not supply these facts. Browser Use tools remain
unavailable in this continuation; no CDP/URL-policy workaround or tab changes
were attempted. Do not repeat user screenshot requests as a substitute for
available implementation/evidence work or invent the missing browser settings.
