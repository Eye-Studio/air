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
