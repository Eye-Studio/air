# Character Shadow Backend Setting

## User Contract

Settings -> Rendering -> Character shadow updates selects CPU (default) or
GPU (experimental), using the same full authored mesh. The existing settings
registry/scene-menu whitelist persists the selection in groundSettings.
It applies on next scene entry, not during an encoded frame. The adjacent
localized status reports the actual current owner, not the pending selection.
Returning to Menu reports that the renderer starts with the next scene.

RU/EN labels, hint, menu-only status and active CPU/GPU/actorless status are
localized. A normal selection removes the legacy characterGpuRefit URL override
without navigating or changing other query parameters; the new saved choice
therefore wins on next entry. Existing explicit1/0 diagnostic overrides remain
supported until the normal control is changed.

## Architecture

`engine/render/character-shadow-backend.js` owns a pure typed decision:
requested cpu/gpu, boolean actor capability and optional boolean override.
No actor always yields false, including explicit overrides. Browser app supplies
the game capability (rocketMission=false means the ordinary actor scenes;
glass-liquid exits ordinary app before RHI creation). New typed RHI option
characterGpuRefit defaults false; RHI no longer reads the browser URL to choose
this backend. Existing refit/admission resources and full-geometry CPU fallback
remain unchanged. No shader/ABI/formula/quality/default activation change.
Rocket does not initialize character refit/admission pipelines even with savedGPU.
This is a browser option; native refit/settings parity is not implemented here.

## Verification

Policy matrix rejects ambiguous types and actorless overrides. Host tests execute
actual initRHI/status/listener bodies, checking the typed option, diagnostic signs,
actorless suppression, pending-versus-active status and targeted URL removal.
UI tests cover DOM options/default, handles, registry parsing and locale strings.
Existing teardown tests retain pending/live renderer disposal assertions with
the new host dependencies, not skips. Build app.68ef7dde07/characterf2c076e225
PASS,116 classic scripts including policy before RHI/app.

Actual same-tab trusted HTTPS4202 ordinary menu: RU/EN rendering tab/initial
status, selectGPU -> enter Lab without URL flag -> activeGPU restored. Selecting
CPU while activeGPU leaves statusGPU in English/Russian; re-entering Lab restores
selectedCPU and activeCPU. SavedGPU -> ordinary Rocket starts and shows actorless
status with no new console errors. These are feature/lifecycle checks, not FPS.
Ordinary Orbit also restores GPU without a URL override, reaches all base
reflection/atmosphere ready states, displays the character and atmosphere, and
has no console errors. HUD around28FPS is unmatched observation, not a speedup
or acceptance of orbital placement. Full suite1266tests/1265PASS/1SKIP/0FAIL,
10.68s with the explicit CPU WGSL validator.
All-scene movement, M4/adapter acceptance, automatic GPU default/native parity,
100FPS, cold compiler and full water/world/mission scope remain open.

Cursor character-shadow-settings-ui-20261025-v1-3a4527ee completed209.297s/exit0,
five allowed files/no violations. Coordinator reviewed/integrated and corrected
initial menu-status localization (it must not be skipped by the locale walker),
added policy/host/lifecycle tests. No paid retries or live worker remains.

## Publication

Runtime release c651c8a0917264b7180308ad459bb5426c28246f is public on
https://airengine.tech/. Actions40168109365 completed SUCCESS; build-push
121093209785 and deploy121093386585 SUCCESS. Trusted HTTPS verifier confirms
revision/build2026-10-25T06:10:10.969Z, app.48172e616e.js1495482B,
character.f2c076e225.js832600B and declared UI assets. Clean source audit/build
passed before push. Linux production and local app hashes differ; both were
built from this revision, so record actual delivered bundle rather than assuming
Windows build bytes.

Same existing Chrome tab: published menu shows CPU default and localized new
control; selectGPU -> ordinary Lab URL without diagnostic flags -> all base
reflection/atmosphere passes READY, actual GPU status, image checked/errors[].
HUD70-85FPS is an unmatched observation, not an A/B speedup. Visible multiple
line-light shadows remain a separate transport issue, not fixed by this setting.
Reset QA choice to CPU and returned to public menu. Owned HTTPS4202 server
stopped and no listener remains; stable4173 was preserved. Native/M4 not tested.
