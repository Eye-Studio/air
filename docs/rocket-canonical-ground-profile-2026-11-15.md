# Canonical Ground Hardware Profile Preparation

## Result: Capture Failed, No Hardware Attribution

The single owned attempt is terminal: guard failure is
`Profiler capture/export wall cap90s`, elapsed546.0218692s, cleanupErrors empty.
Profiler2768 and target12212 are absent after cleanup; trace directory is empty.
No exported source-PC, occupancy, register or stall result exists. Do not
repeat this configuration unchanged or raise the cap to rescue it.

The target reached Sun0ground readiness after455.9073222s, eight warm frames,
core/base reflections ready, resident v4 packet and null atmosphere budget.
Pipeline API intervals under instrumentation: directLighting150.911s,
specularLighting157.306s, specularSolarLighting71.626s, atmosphere9.850s.
These are preparation intervals, not GPU frame times or ordinary browser startup.

Retained failure receipt, logs, input settings, ready state and source provenance:
`evidence/rocket-canonical-ground-profiler-failure-20261115.zip`,26624bytes,
SHA256 `74aca8b3a3615f79bc8ada5f9f0946701395d37c62c66098255540b008dab34c`.
The earlier preparation/in-progress notes below are historical. The reduced
sampling frequency did not yield an export; it does not establish why.

The current full-RHI memo trial identifies Sun-0 ground atmosphere at
348.454912 ms. Prior Nsight capture used Sun-0 horizon with a delivered
atmosphere query budget, and lacks representative source-correlated counters.
It cannot explain this canonical dispatch. Do not repeat its failed sampling
configuration unchanged or infer spills from timings.

`tools/rocket-rhi-frame-gpu.mjs` now accepts the strict opt-in
`AIR_ROCKET_PROFILE_CANONICAL_GROUND=1`, requiring the existing five profile
flags. It selects the existing ground sweep view and Sun elevation zero,
omits the old atmosphere budget from renderer creation, and records null budget
in settings/readiness. The default historical profile is unchanged.

The same eight warm frames, readiness checks, token/PID release gate, pass
markers, bounded steady loop and cleanup remain. This is QA tooling, not a
runtime optimization, production setting or measured hardware result.

Eight CPU tests cover strict admission, candidate isolation, view/budget source
wiring, release and steady lifecycle. No GPU profile has executed this mode yet.
Next receipt must pin actual shader/input identities and distinguish physical
registers, spills/local memory, occupancy/limiting resource, active lanes and
source-correlated stalls. Missing counters must remain unknown. No cap increase
or quality reduction is justified by this preparation.

## Owned Launch In Progress

The launcher now exposes `-CanonicalGround`, verifies the ready receipt names
`sun-0-ground` with null budget before release, and retains that mode in its
guard. With `-SourceSampling` it uses 32768 cycles instead of the historical
4096. Local Nsight `--help-all` identifies this as an interval, not a sample
count, and recommends increasing it when samples drop. Thus collection is
eight times less frequent; this does not guarantee complete counters.

Twelve launcher/capture CPU tests pass. A single owned launch started under
profiler PID 2768, output `.air-agents/rocket-canonical-ground-nsight-20261115`.
At publication of this note it is still preparing; no trace or hardware result
is claimed. Preparation480s/capture-export90s/total570s and all memory/output
caps remain unchanged. Do not restart merely because a polling call times out.
