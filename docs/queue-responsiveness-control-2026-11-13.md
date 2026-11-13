# Tiny Queue Control: Long Tail Not Reproduced

`tools/queue-responsiveness-gpu.mjs` submits512render-pass clears of a1024square
RGBA8target, resolving two pass timestamps and waiting for queue completion.
There are no engine shaders, mesh queries or application render graph. A1ms
host timer observes gaps during each wait; a2msidle request separates samples.
One RTX run exited0 in8.397s with no GPU validation/uncaptured errors.

Maximum observed queue wait2.774600ms; maximum heartbeat gap is the same.
220heartbeat callbacks arrived across216frames. All512pass timestamp deltas
were zero: this workload does not establish a nonzero GPU execution duration,
whether due to tiny work, timestamp granularity or clear placement. Do not use
its GPU duration to calibrate or compare engine shader cost.

The150-200ms tails from the actual frame capture did not reproduce here. This
does not prove Dawn, Windows, driver or other applications innocent; the workload
and scheduling conditions are different. It only rules out assuming that every
simple queue wait in this environment inevitably delays callbacks by150ms.
Next useful host responsiveness observation belongs INSIDE the real frame wait.
Do not rerun this tiny control unchanged or promote it to game performance proof.

Archive `docs/evidence/queue-responsiveness-20261113/capture.zip` retains512raw
records and exact executed tool source (10928bytes). CPU replay authenticates
all observations/source identity and the observed maximum. No engine changes,
ordinary FPS, native/browser parity, quality or deployment acceptance.

## Actual-Frame Observation Completed

`AIR_ROCKET_QUEUE_HEARTBEAT=1` requires the existing completion-phase diagnostic
and full-body trial. `tools/helpers/queue-heartbeat.mjs` observes host timer gaps
inside the real rhi.waitForGpu call, not after it. It retains callback count,
largest observed gap and its own wait duration; raw timings do not certify a
cause. Timer activity may itself alter callback delivery, so this remains a
diagnostic, not a new cost qualification. The original completion helper and
legacy fencedMs are unchanged. Invalid timer clocks/failed waits cancel timers.

Two injected-clock tests distinguish100mswait with100callbacks from100mswait
with no callbacks and preserve cleanup/failure propagation. Existing capture
replay and runner syntax pass. The actual capture is live under
`.air-agents/aerial-queue-heartbeat-20261113`; no result is available yet.

`tools/helpers/queue-heartbeat-analysis.mjs` first validates the whole completion
capture, then every heartbeat record (including warm frames), timer interval,
counts, finite gaps and containment in the measured queue phase. It retains96
observations per state/role and the three longest waits with exact frame IDs.
Gap/wait ratio is raw data, null for zero wait; no arbitrary responsiveness or
causal threshold is introduced. Six observer/analyzer tests pass. Synthetic
fixtures explicitly include the required clean GPU diagnostic/timestamp fields.
Actual capture completed below; instrumented timings cannot qualify cost.

Child28856 exited0 in537686.787ms with no timeout/GPU errors. All2880frame
records pass observer/phase validation. A canonical view-horizon witness at
cohort4/frame11 has GPU15.466496ms, queue wait205.0408ms, one timer callback and
maximum timer gap204.6813ms. Candidate view-sky cohort5/frame9 has GPU19.6608ms,
queue199.211ms, nine callbacks and maximum gap181.9069ms. Host timer callbacks
therefore were also delayed during those waits. This rejects a blanket claim
that the host stayed fully responsive throughout them; it does NOT identify
GC, native blocking, CPU scheduling or GPU/driver delivery as the cause.

Archive `docs/evidence/aerial-queue-heartbeat-20261113/capture.zip` retains35
files/585361bytes: every cost row, raw analysis, owner and exact QA sources.
Seven observer/analyzer/capture tests pass. These runs use the older selected
runtime and do NOT contain the subsequently prepared empty-character fix.
Next attribution requires GC/native/host scheduling evidence, not another
uninstrumented full trial. No cost/default/browser FPS acceptance follows.
