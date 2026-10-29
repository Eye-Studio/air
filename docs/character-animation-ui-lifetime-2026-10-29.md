# Character Animation UI Lifetime, 2026-10-29

Source inspection found two `change` listeners for the same animation control:
the scene-owned app listener and the unowned `web-host.js` helper. The latter
captured the retired player controller after menu exit. This is a demonstrated
callback/lifetime defect, not measured heap growth or the cause of every hang.

`EngineBrowserHost.bindCharacterAnimUI` now accepts the scene abort signal;
the app supplies its existing controller and removes its duplicate listener.
One active scene owns selection; abort disconnects it. Menu settings remain
document-owned and the GPU/rendering/animation methods themselves are unchanged.

Three tests use the actual host with real EventTarget/AbortController, checking
single delivery, no delivery after abort, replacement-scene isolation/null auto
selection, and actual app wiring without a second listener. Focused3PASS.
Full development suite2423PASS/34skip/2457total50.600s. Clean selective release
2315PASS/21skip/2336total51.505s; build96.9s, dirty=false. The five-path release
verified1992nonasset blobs without promoting unrelated app/native/shader WIP.

## Release Acceptance

Published bb42086988016cc3d4c20fe53d2b9f110210599c, parent69fa1069;
Deploy40903764880 succeeded. Independent public HTTPS verification confirms the
exact revision, bundles and UI assets; public app.3c6ee141e7.js is distinct from
the locally built app.03186c1446.js. See evidence/public-delivery.json under
docs/evidence/character-animation-ui-lifetime-2026-10-29/.

Local ordinary Lab startup, animation preview, menu preview after scene close,
restored automatic preview and reentry passed with errors[]. After Chrome
reconnection, the same checks passed on the ordinary PUBLIC Lab: running preview,
restore automatic, close scene, select falling in menu, restore automatic,
reenter Lab and return to menu. Required readiness messages and errors[] are
recorded separately from the actual image. Existing tab1570324720 was reused;
no new browser tab or server was started. Known FBX SpecularFactor/extra-weight
warnings remain; no console errors were observed.

This accepts the bounded UI-lifetime behavior, not measured callback counts in
the browser, heap growth, foreground FPS, Earth performance or cold compilation.
Real EventTarget tests prove callback ownership independently. HUD readings were
unstable and are not a performance benchmark. Pipeline-cache integration is
still absent; do not claim this cleanup reduces shader compilation.
