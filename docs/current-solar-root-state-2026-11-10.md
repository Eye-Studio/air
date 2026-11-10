# Current Solar Root Termination

## Actual Observation

This follows current-solar-work-2026-11-10.md, not the old synthetic
finite-stagnation experiments. Owned child28016/session87192 exited0 in
115.659s, deadlineExpired=false, errors[]. Selected clean source
2e400584dd77a581890a70fc6d72f2d01e359402 (runtime3eefe06a5), actual v3/fusion
point data and4m resident mesh, Sun36,512x320 ordinary-close fixture. Resident
and relief-only cohorts each have three identical diagnostic repeats.

All84 complete physical Gbuffer/HDR comparisons remain byte-exact and finite.
The targeted tail records24 volume-root events per cohort:22 interval misses
and two iteration-budget exits. Both long roots are sample0, result=-1,
iterationCount1024, flags0, with NO last-step equality or conservative retry.
The two cohorts have identical targeted events.

| Pixel | Previous t | Attempted t | Previous field | Attempted field | Interval end |
| --- | ---: | ---: | ---: | ---: | ---: |
|350,273|1731.981812|1733.554932|5832.464844|5834.037109|1816.295410|
|412,251|1796.299194|1797.872314|5915.082031|5916.655762|1799.756714|

Both final stepT values are1.5731022357940674 and equal trace.z; trace.y is
1.1448009014129639, trace.w0. Actual rate is1.000494122505188 and
1.000415563583374 respectively. Thus the final step is support-distance-limited,
NOT field/rate-limited. This does not prove which distance-producing branch was
taken, that all1024 steps have the same cap, or the contribution to GPU time.
No stagnation shortcut is justified by these observations.

## Implementation And Evidence

tools/solar-root-state-source.mjs extends the existing group3:0 diagnostic
buffer, with no extra binding or ordinary pipeline change. Each selected pixel
has12 events of128bytes. Events retain root arguments, interval, pre-attempt
t/field, attempted t/field, step/rate, before/after trace, return class, iteration
count and last-attempt flags. All nine canonical return expressions are retained.
Early interval misses do not invent trace values; initial hits retain their
initial trace but have no attempted-step state. Tail allocation adds3072bytes
for these two targets. AIR_SOLAR_ROOT_TARGETS requires existing work diagnostics.

tools/helpers/solar-root-state-readback.mjs validates publication/poison, finite
values, live unit rays, iteration/return contracts and last-step flag semantics.
tools/pack-solar-work-evidence.mjs verifies target events against pixel-level
scope3 calls, total steps and maximum, in addition to existing source, physical
buffer and deterministic-repeat checks. The old work-only archive remains valid.

docs/evidence/current-solar-root-state-20261110/qualification.zip retains all
pinned source/data/images/counters through content-addressed deduplication:
24178237bytes, SHA256
fca84f81b4bac9b7e8f61845117755ce97bfe6296d8b69a0e3bffe0285f2c087.
Thirteen focused tests pass/0skip/0fail in4.607s, including Naga, both durable
archives and rehashed negative termination/state controls. Independent Mencius
read-only review found no concrete diagnostic blocker; its missing archive-test
observation was addressed by tests/solar-root-state-evidence.test.mjs.

```text
node --test tests/solar-root-state-evidence.test.mjs tests/solar-root-state-source.test.mjs tests/solar-root-state-readback.test.mjs tests/solar-work-evidence.test.mjs
```

## Next And Limits

Investigate the actual support-distance branch/geometry that caps these rays;
reuse these captured arguments, not unchanged synthetic counter captures. Any
support skip needs conservative first-root proof and same-input full-frame cost
qualification. Do not cut budgets, import a stagnation guard, or retry the closed
shell-prefix candidate: it was17-18% slower on actual daytime frames.

This is tools-only evidence, NOT a runtime optimization or daytime-FPS fix.
No application build, deploy, Chrome manipulation, full suite, Cargo, native
window or Metal acceptance was performed. Full original project goal remains
active, including the user's unresolved dotted Sun contour and visual checks.
