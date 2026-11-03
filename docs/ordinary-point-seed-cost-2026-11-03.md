# Ordinary Earth Point-seed Cost

This is the ordinary authored Earth spawn, not the closed23N/4000m overhead
view. Candidate remains private/off by default. Public camera fix2a092654 is
independent and delivered through41588488359; main docs0524dd03 records that.

## Controlled Measurement Changes

The local manual GPU-burst route now supports ordinary ball/follow and free
camera modes. Snapshots use the ACTUAL committed `postPrevCamera` pose/FOV,
not unrelated free-camera variables. Missing/nonfinite poses and clock values
reject before timing. Shader time is captured at arm time; characterDt and
simulationDt are zero only while the private batch is active. Existing ordinary
and precision/lab-turn clock behavior remains covered by executable tests.

Actual app939d578692/charactercac365bc51 first240-frame ordinary batch completed
but selectionStable=false: committed camera moved about20micrometres. The raw
`ordinary-batch-on-epoch1.json` is retained and NOT accepted as comparative cost.
The zero-dt Jolt path still syncs positions and corrects planet penetration.
Thus dt=0 alone is not a frozen scene. No global physics semantics were changed.

The private batch now reuses the last real physics result/support with EMPTY
contacts, instead of invoking stepPlayer again, and omits motion constraints.
Normal frames still call the actual physics engine and refresh the saved result;
completion resumes normal time/physics. Readiness requires a real prior result.
This is fixed-render diagnostics, not gameplay simulation performance or FPS.

Independent Codex Erdos tests actual committed ball/free poses, clock modes,
camera/source instability and completion/rearm. Coordinator added strict missing
pose/finite-time checks and frozen-physics call-count regression. Focused21PASS.
Full2932/2924PASS8skip0fail87.187s preceded the final frozen-physics addition;
that final combined build/runtime gate is recorded separately when available.

No accepted ordinary ON/OFF/ON result yet. Keep `workloadCertified:false`:
source/camera snapshots do not certify every GPU buffer or streamed imagery.
Do not loosen exact stability checks or repurpose the overhead12-13% win.

Final frozen-physics source checks:2933tests/2925pass/8skip/0fail101.796s;
production buildPASS160.4s, appa9ada450f2/charactercac365bc51. All local jobs
terminal. This final source is staged on the existing private HTTPS test path;
actual ordinary frozen-camera runtime acceptance remains pending.

Between separate manual batches normal gameplay still resumes. Even if each
individual batch is stable, compare its start camera/source with the other arms;
do not call differing follow-camera poses a matched A/B test. A deterministic
multi-arm scene hold, or an already identical committed pose, is required before
using such runs for default admission. No approximate tolerance was introduced.
