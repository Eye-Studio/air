# Resident Relief Workload And Clock State

Recorded-schedule QA ONLY, not GPU adaptive queue generation or full-game FPS.
Same actual12077queries/14batches/70passes as explicit-latitude capture. Each
batch owns disjoint256aligned case/work views, same shader bytes and immutable
actor/camera roles. One submission executes all passes, then reads back once.
Every active byte matches original per-batch GPU outputs in every repeat.

Initial PID27416 terminal0/13.921s:5samples92.537,93.520,10.945,10.813,10.486ms.
Follow-up adds read-only NVIDIA telemetry and30samples, NOT unchanged retry.
PID27872 terminal0/14.451s,11resources released/errors0. First92.602/92.668ms,
then26.149ms; last10 samples9.306..9.699ms. Monitor simultaneously records
P8/210MHz core/405MHz memory followed by P0/1665..1920MHz/7001MHz memory.
Telemetry is sampled, not correlated GPU-instruction tracing. No driver clocks,
power settings, browser tabs or system protections were changed.

GPU interval spans all70passes and their gaps, excluding compilation, uploads,
host scheduling, later copies/readback. This shows earlier~99ms cannot be
treated as steady shader throughput. It does NOT prove end-to-end adaptive
traversal9ms, controlled A/B improvement, fullframeFPS, P95 or coldstartup.
Fourpipeline preparation and all-world/runtime parity gates remain open.

Archive evidence/relief-resident-telemetry-20261112.json.gz4571542B,
SHA256bd4a2b5236805abca0d252bd096ff2460887c05da4c80f68d6bc9af07206545e.
Contains all30outputs/timestampwords/report/telemetry. Independent checker
derives view offsets/counts from original capture and checks every active byte
and duration.2tests reject late-output corruption/forged timestamp. No rerun
required for offline verification.

Popper reviewed roles/views/timing semantics. Future writer additionally pins
the input archive hash, derives counts and drains validation scopes on failure;
these host guards were added AFTER this recording, not retroactively executed.
Next implement actual bounded GPU-resident queues/indirect counts, preserve
UNKNOWN on capacity/budget failures, then fullRHI/view/image/cost acceptance.
