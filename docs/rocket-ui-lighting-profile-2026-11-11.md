# Rocket Authored UI Lighting Diagnostic

## Workload

`tools/helpers/rocket-ui-lighting-profile.mjs` reads the selected checkout's real
HTML through its actual settings registry in JSDOM, without executing its app
or fetching resources. The opt-in `AIR_ROCKET_UI_LIGHTING=1` in
`tools/rocket-rhi-frame-gpu.mjs` applies only enableShadows=1, shadowMethod=3,
enableSmartReflections=1 and autoExposure=true. Mission FOV is preserved.
Source hashes are retained. Strict admission excludes shader candidates,
headlamp/transitions and paired schedules; real dual-point residency and all
three view directions are required. No ordinary browser settings are changed.

This is NOT full browser default parity. Resolution remains render512x320,
display1024x640; camera/geometry are authored and frozen, no streaming, RAF/UI,
live world update or ordinary auto-exposure feedback controller is run. The RHI
receives the automatic meter request, but completed meter samples are not
retained separately. Do not claim that all browser exposure behavior is tested.

## Actual Hardware Result

RTX3060Ti/D3D12, actual selected production RHI, source runtime263b31486.
Owner16892 exited0 in298.057s, no deadline/GPU error/texture warning. Original
user tabs were not touched; external GPU contention is not excluded. Core and
base reflections are ready. The pair bank is current/unrequested/null: initial
bank admission, not a tested browser migration. All36 raw capture files and169
source identities are retained. Horizon PNG inspected: actual Rocket, ground
and sky present. Rigid-on/off changes6358pixels.

| View | GPU Median / P95 ms | CPU Encode Median ms |
| --- | --- | --- |
| Ground | 5.767168 / 6.225920 | 1.018100 |
| Horizon | 11.403264 / 11.468800 | 1.138800 |
| Sky | 2.883584 / 2.883584 | 0.818500 |

Each view has12warmup and28measured frames. Full-encoder GPU timings include
late Rocket drawing, output/post/blit; all28 measured frames per view allocate
zero buffers/textures and upload zero images. Horizon Primary median4.718592ms,
Direct4.456448ms dominate this preset. These do NOT add to a frame-time proof
by summing independently calculated stage percentiles.

Logged pipeline operations: Direct98824ms, Specular107139ms, Solar37669ms.
These are not isolated compiler CPU/cold-cache measurements or GPU frame cost.
The earlier hard-shadow control is a separate sequential run; its timing
differences are NOT controlled causal gains/regressions. This diagnostic still
does not reproduce the reported333ms frame, and is not a3FPS fix or targetFPS
acceptance. Next attribution must include browser host/streaming/settings and
actual viewport/demand, not another unchanged frozen-preset retry.

## Evidence And Verification

`docs/evidence/rocket-ui-lighting-20261111/capture-v2.json.gz`:254857bytes,
SHA256 `7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7`.
The authenticated parent-CAS is the retained13.31MBcamera-residency v2 archive;
18new blobs avoid duplicating the unchanged terrain/source data. Both archive
and parent hashes are checked before resolving any shared record. Earlier
untracked full-archive draft is not part of the accepted evidence.

`validateRocketUiLightingCapture` admits this profile separately; old ordinary
camera control rejects it. `tests/rocket-ui-lighting-capture.test.mjs` verifies
raw completed owner, full terrain/source identities, lossless PNG/readback,
readiness, every measured pass/resource count and rejects inconsistent settings.
Profile/retained-camera/capture tests:6pass; combined with diagnostic-export
tests:19pass, no skips/failures. No native/mobile/fullproduct qualification.

Reproduce using the installed Dawn index.js and selected source checkout:

```powershell
$env:NODE_OPTIONS='--use-system-ca'
$env:AIR_ROCKET_CAMERA_RESIDENCY='1'
$env:AIR_ROCKET_VIEW_SWEEP='1'
$env:AIR_ROCKET_UI_LIGHTING='1'
node tools/rocket-rhi-frame-gpu.mjs <dawn-index.js> <new-output> <selected-checkout> https://192.168.2.80:4173
```

Owner deadline480s. Do not overlap other owned GPU jobs, close user tabs or
disable TLS. Unchanged successful runtime263b31486 delivery is recorded in
`scene-diagnostics-export-2026-11-11.md`; QA-only evidence requires no redeploy.
