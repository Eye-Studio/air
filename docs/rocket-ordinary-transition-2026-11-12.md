# Ordinary Local Rocket Transition

The user authorized launching Rocket in the existing Ground Chrome tab. No new
tab/reload/production navigation, quality, camera or flight changes occurred.
Settings were opened only for explicit CPU diagnostics downloads, then closed.
Localdist is dirtyd70e9c968/built2026-11-11T17:44Z, NOT publice1cf050ed and not
the RGB aerial candidate. Therefore these observations do not qualify a release.

Three actual exports, retained in docs/evidence/rocket-ordinary-local-20261112:
- preview.json,12:48:27Z: core ready, reflections compiling, single-point-v3,
  point-pair request queued awaiting active-image. HUD around58FPS.
- reflections-ready.json,12:55:08Z: reflections ready, single-point-v3 still
  current, point-pair compilation active. HUD around48–49FPS.
- point-pair-ready.json,13:10:52Z: current/requested point-pair-v3-v4 ready.
  Earlier13:08:46Z HUD observed27.5FPS and camera-point active.

All exports are visible/focused, actual CPU encoded dimensions788x559, UI
pixelScale2/FOV70, shadows/reflections/AA on, GI/DOF/frame generation off.
GPU timestamp profiling was NOT requested, framePerformance null. Diagnostics
are CPU staging, not GPU completion or exact matching display-frame evidence.

No owned GPU probe ran alongside this ordinary session. Short unit checks and
an evidence archive operation did occur between observations, not a controlled
steady-state timing trial. Game time/Sun and automatic camera exposure continued.
Thus the FPS drop correlates with point-pair activation but is NOT causal A/B
proof, pass attribution or a current production3FPS reproduction. Keep the next
step focused on actual CPU/GPU pass profiling, not arbitrary detail reduction.

Permission to navigate THIS SAME tab to current production Rocket with framePerf
and gpuPassPerf is pending. Do not interpret launch consent as blanket tab control.
The active browser now consumes GPU; do not start another hardware cost trial
without first arranging an uncontended slot.

An additional old-local UI observation: camera FOV label showed125degrees while
slider accessibility value and exported setting were70. This is a settings-label
consistency follow-up, not a changed renderer FOV or proof of a current-main bug.
