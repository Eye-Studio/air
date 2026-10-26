# Native Checklist Dynamic Height

## Root And Fix

Optional compilation already uses the same ShaderProgress owner and queues all
active stages. The missing rows were a display defect: egui Area retains its
previous rect; ScrollArea then measures available height against that old rect.
The initial10-row panel remained181px tall when20 rows arrived. No progress
ownership, shader scheduling or timing storage change was required.

`native/src/ui/shader_checklist.rs` explicitly releases the stale vertical
constraint with set_max_height before constructing ScrollArea. Both use the
same limit: min400px, screen height minus32px, clamped positive. Initial short
lists still shrink; long lists keep the existing scroll widget and bounded
viewport. Existing error color/wrapping and retained completion timings stay.

## Evidence And Limits

New real-egui regular test `checklist_grows_when_optional_rows_arrive` renders
multiple frames at1280x800. Before fixFAIL,181->181 after appending waiting rows
(native-checklist-growth-before.log). After fixPASS; expansion exceeds50px and
80-row list remains<=430px including frame (native-checklist-growth-after.log,
final expanded test also in full suite).

Final CheckOnly all native targets PASS1.02s
(native-checklist-all-targets-check.log).

BuildOnlyPASS5.39s. Regular suite71PASS16ignored in5.15s, including the new108-
module HLSL gate (native-checklist-regular-tests.log). Actual windowed DX12
RTX3060Ti Orbit inspected after `Shared Pro optional ready: Reflections`:
20rows visible, including all Glass/Specular stages and their completion times;
Earth/atmosphere/stars/tube/actor image continues. No ERROR/Validation log lines.
Logs `.air-agents/native-checklist-{stdout,stderr}.log` are local evidence.
This is not a new FPS measurement, reduced shader compile time or all-platform
acceptance. Mouse-wheel interaction with a >400px list was not separately
exercised in the actual game; synthetic long-list viewport bounds are covered.

Old native3804 closed intentionally from MENU for relink; newPID6348/windowed
1280x800 remains the only native game process. Browser flight, browser tabs and
HTTPS server untouched. No web/runtime shader changes or web deploy.

Cursor job native-optional-checklist-20261026-v1-47203b16 timed out240.863s,
exit1, no changes/report/violations. No paid retry. Coordinator reproduced the
UI failure, implemented the narrow fix and performed tests/live acceptance.
Do not describe that worker as a completed implementation or review.
