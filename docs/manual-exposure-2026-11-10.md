# Manual Aperture And ISO

`env/browser/app.js` previously set manual ISO toward `100*apertureArea` while
also multiplying exposure by `apertureArea`. At equilibrium this applied the
aperture's inverse-square gain twice. Opening f/5.6 to f/2.8 produced16x rather
than4x brightness; f/1 saturated the96x exposure clamp instead of31.36x.

With auto ISO disabled, ISO now settles to100 independently of aperture. There
is no authored manual ISO control in the current browser UI. The existing5/s
transition from the automatic value is retained, so toggling does not abruptly
change the image. Exposure uses the updated ISO from the same frame. Automatic
metering/iris/ISO policy, optical aperture/DOF and display transfer are unchanged.

`tests/manual-camera-exposure.test.mjs` executes the actual application manual
branch with real shared EngineWorld camera/smoothing functions. It checks five
f-stops, inverse-square response, optical aperture, previous automatic ISO25 to
51200 and30/60/144Hz convergence. These are CPU policy tests, not a rendering
screenshot or a claim that the reported daylight stars/white smoke are solved.

No WGSL/pipeline changes, GPU passes or resources are introduced. Native's
camera controller is not changed; native UI/optical-camera parity remains an
independent open requirement. The full project goal remains active.

## Release Evidence

Root focused camera/stellar checks:10passed. Clean selected full suite:3509tests,
3467passed/42skipped/0fail in56.463s. The42skips are not native/GPU acceptance.
Selected commit298604ea7cf5325736900326932a4ad8df2e8c79 contains only the manual
branch correction, tests, this document and its skill entry. Clean build118.3s;
local app.4403f6ecf3.js, character.9ed8f7924a.js, styles.be87a848e6.css.

Main was pushed once. Deploy42833662553 completed SUCCESS. Independent trusted
HTTPS verification checked public revision, both landing/game pages, all five
content-hashed bundles and four UI assets; public app.f0adc5f09a.js differs from
local only by the normal separately obfuscated build. Raw delivery receipt:
`docs/evidence/manual-exposure-release-20261110/public-delivery.json`.

LAN4173 independently verified the same runtime revision after built bundles,
HTML and finally build-info were copied into the existing served dist. No
server restart, Chrome navigation/reload, repeated deployment or Telegram
network-test message. This is delivery/CPU-policy proof, not a visual repair
claim for the user's daytime-stars screenshot, nor a whole-frame FPS result.
