# Actual Rocket steady range capture

Range-only Nsight capture completed327.624s, profiler3340/target10656 terminal0,
guard failure=null/cleanupErrors=[]. Both PIDs absent afterward. Direct launch,
unchanged clocks/debug policy and pinned loaded PIX runtime. Browser tabs and
root dist/server untouched. Selected renderer main65ef23297, frozen Rocket
Sun0/horizon512x320, core/base reflections ready and8warm frames before release.

The preceding full source-sampling capture is retained separately under
docs/evidence/rocket-profiler-phased-failure-20261113. Its capture/export90s
cap fired at406.435s, no trace export, explicit sampling-drop warning. Do not
increase that cap or repeat that full sampling configuration unchanged.

The successful capture disables source sampling and shader pipeline collection,
not geometry, lighting or terrain. It STILL reports periodic sample drops.
This changed collection scope produced an export; it is not proof of the exact
cause of the prior failure or a renderer performance fix.

## Independently replayed results

D3DPERF_EVENTS contains102 ordered steady pass records. Every major pass has12
records; exposure meter has6. Event/counter labels match exactly in order.
Required RocketCapture/steady/pro-atmosphere labels are actually present.

| Instrumented range | Records | Mean ms |
| --- | ---: | ---: |
| Primary trace | 12 | 7.221 |
| Direct transport | 12 | 39.673 |
| Specular transport | 12 | .827 |
| Atmosphere | 12 | 71.798 |
| Rigid surface | 12 | .015 |
| Output | 12 | 1.109 |

These are range durations, NOT ordinary frame median/P95/FPS. No offset-based
proof of complete untruncated frame intervals is supplied by these flat tables.
FRAME.xls reports1531.88ms for the exported captured interval, despite requested
100ms/12submits. Do not present1531.88ms as one game frame or claim the requested
100ms was an observed hard trace-duration bound.

Atmosphere has only ONE finite metric row out of12;11rows have151missing values
each. The sole available SM45.7873%, LTS.285195%, DRAM.569173% observation is not
a representative mean or proof of bandwidth/register/occupancy causality.
Missing nan cells stay unknown, not zero. Source-PC/SASS data is absent.
The new bounded evidence reader reports incomplete coverage explicitly and
rejects failed owners, warm phases, misaligned rows and invalid numeric timings.

This narrows the next performance work to the expensive registered atmosphere
and Direct ranges in THIS fixed scene. It does not establish a universal
bottleneck or qualify the user's ordinary browser3FPS, another scene or native.
Do not rerun the completed capture merely to seek cleaner numbers. The original
quality/terrain/full-frame acceptance gates remain open.

## Retained evidence

Raw portable exports, ready/guard/logs, input settings, factory provenance and
executed helper snapshots: docs/evidence/rocket-atmosphere-nsight-ranges-20261113.
Proprietary trace stays local:11971483B,
SHA256052d087cb2dfab8d3378cea518a54556ddbd531bd52345662fb539fdcd1bc2fb.
Relief packet12886552B/SHA77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945
matches the already-retained pinned packet; no duplicate packet is committed.
Nsight terminates its target after export: there is no final renderer teardown
or image acceptance receipt. OS-owned cleanup is not explicit RHI disposal.
