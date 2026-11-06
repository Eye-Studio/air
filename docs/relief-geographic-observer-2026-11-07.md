# Actual Geographic And Parent Observations

## Implementation

This executes the next gate after the CPU geographic/parent1 envelope in
docs/relief-geographic-support-2026-11-07.md. The previous continuation made
concrete source/evidence progress; this checkpoint performs an actual GPU run.

The existing relief-segment-observer-stage.mjs gains explicit geography mode,
requiring coordinate and sample modes. Default16B, coordinate32B and sample48B
formats remain unchanged. Optional80B output adds two vec4records:

- DirectionXYZ and latitude in degrees.
- Longitude in degrees, parent height, radial altitude and zero padding.

All23retained canonical functions remain byte-identical. The entry invokes
globalReliefDirection, globalReliefLatLon, globalReliefSampleHeight and
globalReliefRadialAltitude directly; it does not replace their mathematics.
Group3/binding4 stays the existing storage output with minBindingSize80.
No ordinary scene, RHI contract, shader feature or setting is changed.

tools/relief-geographic-observer-cases.mjs checks all20finite lanes, padding,
four poison-tail records, rounded position/geographic/parent containment and
separately the v3 arithmetic relation field=radial-mix(parent,point,weight).
That last check uses OBSERVED scalars: it does NOT derive a radial envelope or
whole-ray field bound. v4 camera/mask composition is explicitly unsupported.
Unresolved cases are counted separately, not turned into successful containment.

The existing runner reads the actual captured uniform frame, compacts earlier
record prefixes into their unchanged analyzers, and gates every escape count.
-ObserverGeography requires -ObserverSamples, -ObserverCoordinates and the
existing standalone observer/query guards. Tests exercise all32flag combinations.

## Actual Result

One hidden owned child33804 ran and exited0 in37.648s. Wrapper failure:null,
cleanup errors:none, GPU errors:none. Hardware is RTX3060Ti/Dawn0.6.2 D3D12,
driver32.0.16.2114. No clock, power, driver, security or counter settings changed;
no new browser or app windows. The existing6GiB/120s/256MiB owned-job caps apply.

| Observation | Original | Changed Origin-Y(+16m) |
| --- | ---: | ---: |
| Samples | 5334 | 5334 |
| Supported / unresolved | 5334 / 0 | 5334 / 0 |
| Position / direction / latitude / longitude escapes | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| Parent-height / observed-scalar composition escapes | 0 / 0 | 0 / 0 |
| Minimum observed radial altitude | 340.6034240722656m | 346.859130859375m |
| Maximum observed radial altitude | 6258.65869140625m | 6265.11181640625m |
| Earlier48B prefix records changed | 0 | 0 |

All5334fields and coordinates change with the input, as before. Earlier
position/field/coordinate/point-sample records remain bit-identical for BOTH
runs. Every output padding lane is zero; normal/changed tail poison and full
omitted-dispatch poison controls pass. Prior selected field support retains
0violations and0unsafe among610selected clear samples.

These are finite selected observations, not an all-points/whole-segment proof.
They do not supersede the CPU geographic8unresolved leaves or the separate
point-source20unresolved leaves. The initial analytic domains still apply.
Radial min/max are observations, NOT error margins or safe epsilon choices.
Pipeline creation177.493ms is context, not cold compilation/scene/FPS timing;
most wall time includes CPU envelope analyses. No performance gain is claimed.

## Evidence And Continuation

docs/evidence/relief-geographic-observer-20261107 retains report/guard and seven
lossless raw artifacts: inputs, cases, exact stage/layout, normal readback,
changed inputs/readback and omitted readback. Stage WGSL SHA-256:
40291dc1581dccefadf2da7c1ed3b0585f4267258553ced2505356b94b510b04.
The field closure remains the audited published
8546ba9e9606ea1576ca4c37878505cb4730b6f8e82b69498017f63f7077ca34.
Historical evidence/pins are unchanged. The world frame is recorded explicitly:
radius6371000m, camera height370m, camera[0,0,0], body[0,-2489465,-5864888.5].

Reproduce with the preceding pinned observer Capture, OriginalCapture, RayDump,
DawnModule, RootQueries and a FRESH OutputDirectory, adding:

```text
native/tools/profile-dawn-sky.ps1 -Standalone -ReliefSegmentObserver -ObserverCoordinates -ObserverSamples -ObserverGeography ...
```

The next required layer is a source-derived rounded radial error envelope and
complete field composition that PRESERVES ray/radial correlation. Do not
substitute the width of a broad position box or the observed maximum error.
After that, GPU hierarchy admission still requires exact-root/image and ALL-pass
cost gates. No per-ray CPU diagnostic belongs in the game. This tools-only
checkpoint is not a production deployment, browser/native/Metal visual or
performance acceptance, or full-goal completion.

Verification:139focused/related tests pass plus6independent retained-byte tests,
0fail/0skip; both compressed logs retained. The retained checks pin all seven
raw artifacts, actual frame and WGSL, verify old48B prefixes/controls/pads/tails,
replay normal/changed analyses once each, and reject rehashed semantic mutants.
Observed radial/composition checks remain explicitly distinct from a radial
envelope. Same-helper replay is consistency evidence, not a new GPU run or
universal numerical proof. Ordinary pass assembly succeeds. The previously
documented34historical specular audit-pin failures were not silently refreshed
or called green. A reused Codex specialist authored the analyzer/unit tests and
independent retained checks; coordinator owns stage/runner/guard, GPU execution
and acceptance. Cursor's paid-executor breaker was not retried.
