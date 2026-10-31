# Actual Earth Camera Geometry

The ordinary initial-image obstruction was NOT established as follow-camera
compression. Do not patch collision distances based only on the screenshot.
The already-published sphere sweep is described in
`follow-camera-prop-sweep-2026-10-29.md`; it was not reimplemented here.

One on-demand, visible diagnostic captured actual last-render CPU values:
`evidence/planet-regression-isolation-2026-10-30/earth-camera-actual-geometry.json`.
Ordinary Earth, third person, yaw179.931/pitch-5.781, effectiveFov120,
character height1.701657m; camera-to-anchor requested/actual2.471675m.
hitT=safeT=requested distance; terrain and box correction stages leave the
eye unchanged. Actual eye is about1.67m above its local sampled ground point.
Thus this case does NOT reproduce an eye pulled into the character or house.
It does not prove arbitrary poses or the earlier frame are correct.

Independent source review found the minDistance parameter unused, but supplied
no actual-DEM witness for the initial image. The nominal yaw180 eye is north
of the actor, away from the house front. Forcing a minimum distance without
solving obstacles could push through a wall; no speculative solver edit was made.

Diagnostic source `env/browser/camera-probe.mjs` captures only on explicit
button request and removes UI/listeners/source references on scene abort.
The app hook records resolver stages and actual rig/terrain/object values.
It does not read submitted GPU pixels, change camera/physics or send data.
Probe test1PASS and existing actual-source sphere sweep7PASS.

Local `/ground/camera-probe.html` uses unobfuscated diagnostic bundles, NOT a
release/performance build. Its staging receipt verifies263 source inputs.
All engine/classic inputs except diagnostic app, and all ordinary ESM inputs,
come from frozen eb40. The first staging attempt correctly rejected a differing
research scene-buffer file; subsequent staging explicitly selected frozen inputs.
Receipt `.air-agents/camera-probe-stage.json`. Do not use HUD/idle timing as FPS.

Raw current view is night; its saved image preceded final reflection readiness.
Later AX/logs show atmosphere/required reflections ready with errors[], but no
new final-image quality acceptance is inferred. Normal menu exit removed the
probe. Original full planetary/camera/game/performance gates remain OPEN.
