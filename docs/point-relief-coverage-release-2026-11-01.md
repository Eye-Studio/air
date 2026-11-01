# Point DEM Coverage Release

Runtime commit dc851dcf254cb289871063094b80ccc0f994603d is an isolated successor
to e568b921/main. Implementation/policy: docs/point-relief-coverage-2026-11-01.md.
It contains no research mesh, renderer selection or shader algorithm changes.

Clean release full Node suite:2834 tests/2808PASS/26skip/0fail,90.08s, using
`node --test --test-concurrency=4 tests/*.test.mjs`. External network live test
is one of the explicit skips. Prior actual provider/worker/HTTP/loader run
PASS322.53ms is described in the implementation receipt; no repeat for timing.
Clean `npm run build` PASS117.6s, app834fde872a/character3a4ffd4548/stylesbe87a848e6.
Manifest revision dc851dcf, dirty:false. Build/tests logs retained under
docs/evidence/point-relief-coverage-2026-11-01/. No native run; shared loader
logic is platform-neutral, but this is not native feature-parity acceptance.

Push to main succeeded. Deploy41333570664 SUCCESS2026-11-01T17:55:47UTC.
Trusted HTTPS verifier PASS: exact revisiondc851dcf, clean manifest, landing/game
HTML references, declared bundles and UI asset bytes/hashes. Published obfuscated
app13a612ad20 differs from local834fde872a; these are separate builds, not an
assertion of identical obfuscation bytes. Character/CSS match the declared build.

Actual public point5040/1072: first202/preparing, then200 with canonical root/key,
statusunavailable/reasonsource-coverage and license notice. No fabricated ready
entry or binary. Public same-tab game menu opens; console errors[]; two existing
FBX importer warnings (unsupported SpecularFactor / extra skinning weights) are
retained in saved warning/error log, NOT described as a clean warning log.
Screenshot saved. No scene boot/GPU/FPS/native acceptance in this delivery gate.

No graphics/FPS improvement claim is attached to this data-policy fix. Full goal
remains active. This docs/skill/evidence follow-up does not require another deploy.
