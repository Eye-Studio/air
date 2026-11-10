# Solar Shell Demand: Rejected

## Actual Change

The new candidate redirected ONLY the body query inside `opticalDepthToSun`.
It evaluated the same base-sphere roots and global outer-shell far root before
the full body wrapper. If both sphere roots were<=0.01 and the global far root
was<0.01, the original global solver would already reject its interval. The
candidate bypassed that global/header work, but still executed the original
resident terrain query with identical origin, direction, minimum, maximum and
strict positive-hit selection. Other calls used the full canonical fallback.

This was not a new terrain exclusion, an approximate height envelope, a
night-horizon shortcut or the previously closed whole-field LOD prefix. It
targeted repeated metadata/wrapper work outside the SAME canonical shell,
not fewer field iterations inside that shell. No quality/resolution/feature
reduction or new GPU resources were used.

Pascal independently found no source-level false-negative counterexample,
including invalid/disabled headers, negative shell radii and NaN guards.
One complete actual Specular module passed Naga before the trial. Source and
review evidence alone did not establish value; the cost trial below rejects it.

## Matched Real-Terrain Result

Owned GPU child13004/session62958 exited0 in138.401s, errors[]. Selected clean
74d4d04edce4548973b7f14646fdc00d6c6ef1f9, runtime3eefe06a5, true v3/fused
point field, resident4m mesh,512x320 close geographic view, enabled Sun power36.
Primary+Direct+five-stage Specular+atmosphere, no actor/atlas/GI/post/presentation.
This is a frozen core, NOT ordinary game FPS.

Two terrain cohorts, alternating original/candidate order,64samples per
profiling mode/variant/cohort,16warmups excluded.512raw timing records retained.

| Terrain | Original Median ms | Candidate Median ms | Slowdown |
| --- | ---: | ---: | ---: |
| Resident |14.680064|17.334272|18.08%|
| Relief-only |14.614528|17.104896|17.04%|

Grouped P90:15.335424->17.825792 and14.942208->17.498112ms. Maximum grouped
first/last-half median drift1.159%. Specular Solar leaf medians:
5.439488->7.798784 and5.373952->7.733248ms. No clock-lock or per-frame hardware
counter trace was collected; the cost result does not identify a compiler/
register/occupancy cause. Candidate Solar pipeline API wall time38.742s is not
a controlled cold-compilation comparison.

The executing harness checked112complete Gbuffer/HDR buffer equalities and
stage-omission controls before reporting success. The bounded rejection archive
does NOT retain large image/scene/scratch buffers, so it cannot independently
requalify those images or actual packet contents. This limit does not invalidate
the retained timestamp/source-based rejection; no quality promotion is sought.

## Evidence And Decision

`docs/evidence/solar-shell-day-frame-20261110/rejection.json.gz.base64` retains
owner/errors, all generated sources/JSON, frame packet and512raw timestamp
buffers. Omitted physical buffers have explicit original hash/size inventories.
Decoded gzip835198B, SHA256
`7fa5fa842fab9c89b48bc2e5ccb6f7d5b78ad99c2c588a44c17323f0166dd8d7`.
The verifier authenticates inventories, exact12source pairs (four changed),
enabled power and recomputes paired timing statistics. Corrupt raw ticks,
truncated samples and a zero-power substitution reject. Five focused tests pass.
An initial new archive-test syntax error was corrected; no GPU rerun occurred.

The experiment is CLOSED. Do not retry by varying the shell padding, renaming
the prefix or reopening the same wrapper/validation-hoist premise. Its source
is parked under `tools/candidates/solar-shell-demand.mjs`, not engine shaders.
The temporary regional-harness flag/import were removed after rejection; the
exact executed harness remains in the capsule. Ordinary shader generation,
selected main, LAN and public runtime remain unchanged. No build/deploy/Telegram
test is warranted. The already delivered zero-source policy remains active.

```text
node --test tests/solar-shell-demand.test.mjs tests/solar-shell-evidence.test.mjs
```

Daytime planet FPS and the full original project goal remain unresolved. This
negative result is not evidence that all analytic visibility methods are slow.
