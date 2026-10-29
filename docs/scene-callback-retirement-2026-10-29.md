# Scene Callback Retirement

Demo-hardening scope: `env/browser/app.js` owns its 87 scene event registrations
through `listenScene`, with the existing scene AbortController. Capture/passive
options remain intact; abort removes keyboard, mouse, touch, settings, resize,
language and diagnostic callbacks. Late registration after close is rejected.
The menu-only DOM bootstrap and document settings singleton are not disposed.

Ordinary RAF and diagnostic timer scheduling retain nullable handles, cancel
on menu exit, release ownership before callbacks and reject late delivery.
Handle zero is valid. GPU-fence rejection after close cannot update scene UI.
The renderer checks close before updating cloud status.

Tests: `tests/ground-scene-teardown.test.mjs` executes actual host lifecycle
and real EventTarget/AbortSignal removal, pending frame/timer cancellation,
late callback delivery and live rescheduling. Existing GPU-burst, rocket
camera, geography retry, shadow setting and restored-water controls retain
their behavioral assertions with the new scene registration seam.

Executed: full worktree suite 2399 PASS / 33 skipped / 2432 total / zero
failures, 49.733s. Focused 29 tests pass. An independent Codex source reviewer
found no concrete regression and requested an executable fence-rejection
after-close assertion; added it and reran the three GPU-burst tests successfully.
No new build or browser runtime acceptance has been executed for this patch.
The published runtime remains the separately verified `194d2eab` release until
the new release's deployment and public checks complete.

## Clean Release Candidate

Selective child `9c746472cc5bfdcbeaeff9cf97d16e772a666678` of main194d changes
eight reviewed paths and only one runtime source, `env/browser/app.js`. Its
86 registrations exclude the development-only GPU-burst control; no diagnostic
host or other branch experiments are promoted. Alternate index preserves normal
HEAD/index. Source verification: 1986 nonasset blobs match Git or CRLF-only
normalization; no extra executable test/shader files. Existing data/dependencies
are reused, not recooked/downloaded.

Clean suite 2295 PASS / 21 skipped / 2316 total / zero failures, 47.166s.
Build 103.8s PASS, app.c7ed95400f.js, dirty=false. Offline gl-native Cargo check
31.32s PASS, 52 existing warnings; no native application runtime claim.
Existing HTTPS4173 serves this exact artifact; previous194d dist retained at
`.air-agents/dist-before-callback-9c746472`. Clean snapshot dist was moved,
not copied, to the server root.

Ordinary same-tab Lab: early exit during startup -> actual menu Lab pick ->
full requested stage readiness -> astronaut/room image -> camera free/actor
toggle -> settings English/Russian restore -> normal menu -> menu settings,
all with errors[]. Persisted settings include local-light intensity0, sunlight
off, atmosphere off; this image is not full-light artistic acceptance. Warm
pipeline-ready milliseconds and background HUD FPS are NOT cold-start/FPS
benchmarks. Evidence in `evidence/scene-callback-retirement-2026-10-29/`.

Main fast-forward push succeeded for9c746472. Deploy40868078212 completed
SUCCESS (frontend/world-data images and deploy; data-check skipped). Actual
public HTTPS verifier confirms revision9c, HTML references, bundle contents and
all declared UI asset hashes; app.bbe844651f.js. Local and container obfuscation
hashes differ; each is checked against its own exact manifest, not assumed equal.

Ordinary PUBLIC Lab reached all requested stages through final atmosphere,
actual astronaut/room image, errors[] and normal menu return/errors[] in the
same existing tab. Raw public-delivery.json/public-lab.* /public-compile.json /
public-errors.json/public-menu.* retain the checks. Same persisted settings
and FPS/cold-start limitations as above apply. Public menu left open, scene
renderer and compiler closed. No deployment rerun or extra Telegram test sent.
Latest verified public runtime is9c746472; full goal remains active.

This does not cancel GPU compilation already inside the driver, reduce first
cold shader compilation, improve measured scene FPS, implement soft scene
navigation or install the standalone pipeline cache. Runtime/public acceptance
is separate from Node tests. No shaders, simulation equations or quality
settings changed.
