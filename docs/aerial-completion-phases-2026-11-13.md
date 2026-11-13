# Completion Phases: Queue Observation, Not Yield

Owned child9376 exited0 in531820.922ms, no timeout/GPU errors/diagnostics.
Same selected runtime source hashes as the previous full-body trial, with new
diagnostic-only host timing. All2880frames validate phase accounting; summaries
exclude the first8frames of each cohort/state. No cost acceptance is granted.

The longest retained candidate view-ground frame has GPU5.308416ms,
fenced179.304ms, queue wait177.6588ms and explicit event-loop yield0.1113ms.
Candidate view-sky: GPU19.98848ms, fenced176.5511ms, queue175.4538ms,
yield0.1178ms. Canonical view-horizon: GPU15.007744ms, fenced178.4411ms,
queue177.4062ms, yield0.1141ms. These are exact individual witnesses, not
additive aggregate medians or a proof that every outlier shares one cause.

Candidate ground median queue wait5.6353ms versus GPU median5.373952ms; its
maximum queue wait177.6588ms shows a long observed-completion tail. This rules
out the explicit setImmediate yield as the dominant phase in these witnesses.
It does NOT distinguish driver callback delivery, event-loop activity during
the queue wait, GPU scheduling gaps or contention by other applications.
GPU timestamps measure our encoder interval, not every wait before it starts.
Do not blame this shader, change quality gates, or declare the host healthy.

`tools/helpers/completion-phase-analysis.mjs` validates the exact schedule,
every warm/measured frame, finite nonnegative durations, complete GPU timing,
monotonic accounting and explicit diagnostic marker. It reports96measured
frames per state/role, median/P95/max per phase and the three slowest exact frame
identities. Queue-observed time is cumulative, never double-counted as a phase.
The cost evaluator explicitly rejects these instrumented reports.

Archive `docs/evidence/aerial-completion-phases-20261113/capture.zip` is421291
bytes/34files. It keeps all complete cost rows, analysis, owner, exact QA sources
and runtime provenance; it intentionally excludes duplicate HDR/display images.
Previous full-body archive owns those quality controls. Seven focused tests
replay this diagnostic, unchanged runtime source identities and actual witnesses.
No ordinary browser FPS, default/native/deployment or overall goal acceptance.

Next attribution must distinguish queue-start/scheduling delay from host
completion delivery, ideally via hardware queue tracing or a bounded host
responsiveness witness during the wait. Do not rerun the same full trial without
new instrumentation, and do not remove the original full fenced-time gates.
