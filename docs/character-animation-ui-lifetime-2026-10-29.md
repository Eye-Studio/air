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
Full development suite2423PASS/34skip/2457total50.600s. Separate clean build,
ordinary runtime and public acceptance of this follow-up are not yet recorded.
It is NOT part of the independently built69fa camera release. Do not merge dirty
app/native/shader WIP or claim pipeline-cache integration from this cleanup.
