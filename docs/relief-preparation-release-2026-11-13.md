# Relief preparation telemetry release

Selected main revision: 65ef23297ca909f70073d63084a5b26e10bbb9bb.
Deploy run 43368281939 completed SUCCESS, including public HTTPS verification.
Independent trusted HTTPS fetch confirmed build-info revision, dirty=false,
app.c61a219ab7.js containing preparationSnapshot, and /docs/ containing the
new preparation-state and polling explanation. No TLS bypass was used.

Scope is five files: RHI preparation metadata, compact browser status,
bank/status tests and public manual. No WGSL, render math, scheduling order,
terrain quality or native changes were promoted. Source review by independent
Codex worker reported no actionable findings. Selected 33 tests pass. Complete
local packaging passed; its pre-CI provenance remained dirty due to an existing
untracked .surface-interest-release-bundle.js, which was not removed or shipped.
Public CI artifact is clean and has a separately generated bundle hash.

Canonical implementation: rhi/webgpu-pro-pipelines.js records immutable
transition snapshots and exact rejection identity. The source bank owns the
records; after cancellation releases its last lease, status can legitimately
return the active fallback bank. Tests inspect an optional active-bank leaf for
cancellation classification instead of misidentifying the fallback trace.
env/browser/progressive-core-status.mjs polls through existing updates at most
once per 200 ms and drops reads/label on abort. No new timer is introduced.

No ordinary browser visual acceptance or speedup is established. Full goal and
reported severe Rocket performance remain OPEN. Do not repeat this successful
deployment or Telegram checks; next work returns to actual performance evidence.
