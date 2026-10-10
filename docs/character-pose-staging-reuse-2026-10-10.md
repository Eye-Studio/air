# Character GPU Pose Staging Reuse

Private perf-web-release candidate atop4a23e9c. Production entry:
rhi/character-shadow-refit-pass.mjs, opt-in characterGpuRefit=1 only.
No shader/ABI/geometry changes and no default enable.

## Ownership And Method

packPose still copies every current position and UV to an owned Float32Array.
The pass retains one host poseScratch and replaces it only when vertex count
changes. writeBuffer copies source bytes synchronously; GPU work cannot retain
the host array. The existing busy/inFlight/duplicate-encoder checks prohibit
overwriting an encoded pose before submit. Each encode still writes the full
GPU input buffer; there is no stale-pose cache or dropped animation frame.
Disposal drops the host reference; existing fenced GPU retirement is unchanged.
Validation failures may rewrite host scratch, never already queued upload bytes
or published GPU packet; subsequent valid input must completely overwrite it.

Baked-v5 position.bin788292bytes implies65691 vertices. Pose staging1313820bytes
was allocated every GPU-refit frame. The candidate retains those bytes instead:
approximately131MB/s fewer fresh large-array allocations at100frames/s.
This is calculated allocation volume, NOT a measured FPS/CPU/M4 improvement;
copying and upload bandwidth remain unchanged.

## Evidence And Open Gates

Actual mock queue snapshots check two successive poses share host storage but
first/second uploaded bytes stay independent, signedzero UVs survive, and caller
mutation cannot alter queued bytes. New size-change/rejection/recovery test
checks4->5vertices reallocation, repeat reuse and no writes on invalid UVs.
Owner lifecycle/admission tests pass17; full987PASS/one explicitGPUskip.
Production build app8bada23885/character644b5c442d loaded in the same IAB2/tab19.
No native shader change or inferred native/Metal acceptance.

Same IAB2/tab19 loaded prior appbf60ce528a/character76544c8341,
normal Lake, GPU refit enabled, Jolt terrain active. Ordinary Space input visibly
produces jump pose and rising height/velocity; not animation-preview mode.
Sun elevation85 via normal UI creates lit ground; FOV90/top-ish view shows
black visor/exterior and two leg silhouettes. Core-only~120FPS during startup
was excluded; warmed evidence is recorded separately below.
Lake water/horizon waist artifacts observed; no complete Lake optics claim.
Ignored primary evidence character-gameplay-refit-20261010/*.png.

Candidate ordinary runtime and mode transitions checked below. Source tests
prove the retained storage/upload contract; runtime does not isolate its speedup.

## Warmed Ordinary Gameplay And Mode Comparison

All enabled groups ready18:50:20.356Z on prior bf60/76544, FOV90/mono,
Sun elevation85 selected through normal settings, third-person Auto, Jolt DEM
active/waits0. GPU->CPU->GPU on same device/view: CPU6.50->9.20->6.50ms,
GPU8.19/p958.32->7.86/p958.13->8.13/p958.33,n120. Scene interval8.30->10.20->
8.30ms. This supports this local-view benefit of existing GPU refit; it does
NOT measure the new host staging candidate or certify M4/all-scenes100FPS.
Clock/auto pose continue; no frozen pixel identity claim.

Actual Space input after full startup shows jumping limbs/rising height6.13->
6.28m and7.7km/h, then return6.15m/0km/h. Restoring canvas focus was required
after a keyboard focus error on the diagnostic checkbox, not a GPU failure.
W/A taps executed without errors, but no long obstacle/underwater or collision
sequence proof. Available console errors empty. Front visor/exterior and leg
shadow projections inspected; complete full-body shadow image remains open.
Evidence gpu-before/cpu-control/gpu-return.{png,json}, full-space/full-move.png
under the same ignored primary evidence directory. Water/horizon artifacts
remain unaccepted. Default GPU enable remains OPEN.

## Retained Staging Runtime Checkpoint

Loaded actual app8bada23885/character644b5c442d; all enabled groups ready
19:00:25.472Z, available errors empty. Same ordinary Lake, FOV90, Sun elevation85,
third-person Auto, Jolt DEM active/waits0. GPU/CPU/GPU comparison, n120:

| Mode | CPU median/p95 ms | GPU median/p95 ms | Scene median/p95 ms |
| --- | --- | --- | --- |
| GPU before | 6.30/6.81 | 8.98/9.24 | 9.30/10.20 |
| CPU control | 9.25/9.71 | 8.65/8.85 | 10.20/10.80 |
| GPU return | 6.30/6.60 | 8.78/8.98 | 9.10/9.90 |

Actual Space input after canvas focus showed height6.05m/7.7kmh and bent raised
leg, exterior suit/black visor and projected legs. Stereo checked in settings
and screenshot; warmed GPU9.70/p959.96, CPU6.40/p956.90, n120, errors[].
Returning mono and disabling third-person removes refit from the complete pass
inventory; warmed free CPU0.60/p951.01, GPU7.93/p958.19, n120. Returning
third-person restores refit and character without reload or GPU errors.
Different cameras/modes are not a performance comparison or cache speedup.

Ignored primary evidence: .air-agents/evidence/character-pose-staging-20261010/
gpu-before,cpu,gpu-return JSON/PNG, jump.png, stereo-runtime.json, stereo.png,
free.png and restored.json/PNG. Clock/pose/waves continue; no frozen image claim.
Cold full startup took about5m46, including63s glossy and75s glass compilation;
this is a separate unresolved startup defect, not warm throughput.
Scope accepted: current retained staging in this ordinary Lake and mode reuse.
M4, native, other scenes, extended collision/underwater, complete body-shadow
image, failure injection and GPU-default admission remain OPEN. Public unchanged.
