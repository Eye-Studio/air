# Public Earth Attribution

Actual HTTPS build-info dc851dcf254cb289871063094b80ccc0f994603d/app13a612ad20,
built17:54:14UTC. Reused Chrome3/tab1570325110; no new tabs/server/native windows.
Raw HUD/screenshots/console/build-info in docs/evidence/earth-production-profile-
2026-11-01. Sun85deg/135deg/intensity36, atmosphere+adaptive ON/cloudsOFF. Jolt
terrain, point relief and3photo layers loaded; atmosphere/reflections ready.
Four FBX warnings, no captured console errors. Auto optics/simulation NOT frozen.

Adaptive checkbox OFF then restored ON, NOT atmosphere disabled. Raw full-frame
medians ON-before79.63/OFF107.58/ON-return90.96ms. NOT accepted C/R/C: observed
GPU clocks1320/1890MHz, rolling/history windows and live optics uncontrolled;
return still mixed fewer field samples. No causal gain/regression/default change.

Same tab reentered with gpuStagePerf=specular; all120samples per required stage:

| Stage | Median ms | p95 ms |
| --- | --- | --- |
| Prepare |4.78|8.14|
| Expand |15.17|22.76|
| local Lighting |1.38|2.36|
| SolarLighting |15.11|24.45|
| Compose |2.75|4.59|

Whole GPU101.88/p95147.82ms; Trace11.50,Direct18.55,field9.14+10.35. Group
medians are not additive. RAF1007.50ms despite visible/focus flags and zero
application throttle/background skips: NOT foreground FPS/locked-clock evidence.
Expansion/Solar remain targets. Source review found no new duplicated sky call;
two dead locals likely DCE'd were not sold/edited as a performance fix.

Saved final frame and returned SAME tab to menu; adaptive restored. Windows-app
URL-confidence guard stopped the previous turn's native focus attempt; no bypass.
Browser-only observation resumed next turn. No deploy. New distinct mask-prefix
candidate is described separately, not included in this public renderer.
