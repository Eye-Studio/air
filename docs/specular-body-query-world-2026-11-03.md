# Body-Query Fission: Actual World Cost Gate Not Passed

## Decision

The new split is bit-exact on the measured actual Earth frame, but it does not
demonstrate useful whole-frame savings. Keep it DEFAULTfalse and out of the
public runtime. Do not repeat unchanged cold builds, scratch packing or tile
tuning as a rescue. Public c11360f41 is unchanged; the full goal remains OPEN.

## Actual Integration

`tests/specular-body-query-world.html` borrows the existing HTTPS4173 game
app5c3d18139c/character22af934ecc. The borrowed game is the already documented
local dirty build, NOT a new clean public delivery. Loopback-only QA overrides
raw frame-target/transport hosts from the research tree; production bundles
and scene/terrain assets are not rewritten.

The established private `frame-source-variant.mjs` and
`capture-compute-sources.mjs` infrastructure was reused, not a new profiler.
The latter now exposes guarded pending/ready/failed compile events. Exact
captured production shader bytes are fed into the shared fission factory;
generated metadata supplies only the unchanged dry384B layout and stage lists.

`specular-body-query-transport-switch.mjs` pairs five/six-stage owners with
identical descriptors, layouts, scene/effects groups, dimensions and view slots.
Both owners retire snapshots together. Candidate allocation failure restores
the published baseline; only an unpublished failed constructor is destroyed.
Diagnostic pairing holds TWO scratch buffers and is not production memory usage.

Source-map identity and original stage identities are pinned before any await,
rechecked after pipeline compilation and before publishing the runner. A source
change rejects preparation and disposes the trial. Readback flights drain before
host disposal. First-use allocations are excluded by the first120 warmup frames
of each240-frame run; retained statistics use the last120 GPU timestamps.

## Actual Image/Data Gate

Same Chrome3 tab1570324723, fixed planet-shadows/day/camera/objects, 788x559
internal /1577x1119 canvas. Real ETOPO/Copernicus collider and NASA4/4 imagery,
actual trace/direct/glass/specular/atmosphere/output. Clear cloud bank, no
glossy/indirect. No alternate root, rough sampling, sky field or terrain LOD.

Original/original control and original/candidate each have ZERO differing bits
and ZERO nonfinite components across all eight fields: primary, albedo,
material, auxiliary, direct, HDR, atmosphere and sceneOut. HDR is nonzero.
These are same-frame GPU image fields before late actor/post; no moving-view,
final display, native gameplay or all-scene quality acceptance is implied.
Actual eligible-row counts were not captured in this world run; controlled-root
lifetime/eligibility evidence remains separately scoped to the previous gate.

Original actual Expand SHA a811429961c90dbc48986895b4aa0c4a700f20f1d34e7439324d01d2cba868d9;
seeded Expand SHA dd59d0a27246441b51ed64cf72d3ecb48e0488c139f3cfff86d2fd51192dd481.
Other captured stage hashes remain unchanged. The candidate cost arm actually
encoded346 candidate frames, zero original/fallback/comparison frames after
mode reset; the six-stage paired owner reports candidate347 including the
earlier comparison. Equality is not claimed solely from a fallback image.

Raw reports are under docs/evidence/specular-body-query-2026-11-03/:
world-control-v3.json, world-candidate-v3.json, world-candidate-status-v3.json,
world-cost-original-before-v3.json and world-cost-candidate-v3.json.

## Whole GPU Cost

Predeclared gate: median at least5% lower and p95 no worse than+5% against BOTH
original controls. Each completed run submitted240 frames and reports120 samples.

| Arm | Median ms | p95 ms |
| --- | ---: | ---: |
| Original before |44.826624|46.4191488|
| Body-query split |45.481984|47.9100928|
| Original after |44.924928|46.7533824|

Candidate median is approximately1.46% slower and already fails the required
improvement against the first control. A third original run was armed, but its
result was NOT retrieved: the browser download API timed out/reset its kernel,
then the existing tab reported debugger unattached. Native Computer Use was
also stopped by its URL-confidence safety check. Do NOT infer the third result,
claim a completed A/B/A from that interrupted observation, restart the game, or
represent this as an accepted fix. No foreground/browser FPS claim follows.

FOLLOW-UP: next turn recovered the SAME existing tab and its completed third
report, without rerunning any arm. A/B/A is now retained: candidate is1.462%/
1.240% slower than controls, whose median drift is0.2193%. Useful-cost gate is
therefore CLOSED/REJECTED, not pending. Raw third report and mode240original/
0candidate/0fallback snapshot: world-cost-original-after-v3.json and
world-original-after-status-v3.json. Menu retirement reports both GPU owners
live0 (world-retired-status-v3.json), console errors[]. Public menu restored.

## Compiler Evidence And Limits

The unchanged baseline itself compiled slowly. Observed UI events include:
glass Prepare107371B69.9804s, Expand96428B11.189s, local76045B27.208s,
Solar87654B105.1654s, Compose69009B29.5073s; Specular Expand105268B12.1657s,
local75888B26.2536s and Solar92101B103.8839s. The new seeded Expand52011B
created in0.4309s. Producer68148B created successfully, but its exact time/full
compile-event export was not retained; do not invent a total startup gain.
These are observed sequential UI times, not controlled cold-cache comparisons.
Current startup bottlenecks include Solar/sky and Glass, not only Expand.
The old scalar sky/visibility and cooperative compiler attempts are ALREADY
closed in the decision ledger; this observation does not reopen them unchanged.

Full Node suite2958total/2923PASS/35skip/0fail,48.379s.17 new host/source-lock/
staging/observer tests PASS. No production build or native check for this
QA-only follow-up; actual GPU world pipelines and comparison executed as above.
Maxwell authored bounded switch/tests, reviewed source-map race/first-use costs;
coordinator fixed race, failure fallback and disposal order, then ran the GPU gate.
