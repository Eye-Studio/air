# OFF Horizon Resolve And Canonical Repair

## Actual Positive And Forced Repair

12012 terminal0/341.632s, RTX3060Ti/D3D12,512x320mono horizon. Positive:
174572attempts/0fallbacks/0overflow. Forced case:174572attempts/1fallback/0overflow.
Both fullRGBA16F HDR BYTEEXACT. Forced selected record2304 has pixel192,156,
ordinal0,epoch2,query readiness0 and repairflag1. Its comparator pixel was poisoned
AFTER fastResolve; canonical repair had to overwrite it for byte equality.
Normal same row epoch1/ready1/flag0. This is actual repair execution, not a vacuous
zero-fallback pass. No GPU errors; no production/native activation.

Raw sources,HDR,640headers percase,sparse records and process/report retained in
docs/evidence/atmosphere-horizon-repair-full-20261112. Independent test verifies
both epoch/count/fallback sets, exact forced row and full HDRhashes/equality.
No paired totalcost/FPS acceptance, allsolarstate/stereo/backend or additional
invalid-ray/provenance cases. Single forcedmissing case is not exhaustive safety.

## Auto-Layout GPU Preflight

25312terminal0/36.611s, RTX3060Ti/D3D12. All4stages compile without errors:
gather11.295s,query2.453s,fastResolve0.164s,repair18.470s APIpipelinewall.
No dispatch/resources; this does NOT qualify explicit RHI, fallback or HDR.
Single fixed-order cache-uncontrolled observations, not cold-start/paired FPS.
Raw sources/diagnostics/report/owner archived under
docs/evidence/atmosphere-horizon-repair-compile-20261112; offline test binds all
compiled source hashes and confirms actual fast WGSL lacks terrain intersection.

Full RHI QA now wired OFF under AIR_ATMOSPHERE_HORIZON_REPAIR=1 with fixed slots.
Every tile executes gather/query/fast/repair before acceptance. Two captures:
normal horizon (0fallback) and forced repair (1fallback). Negative injects missing
readiness at tile312/slot2304, then poisons comparator pixel192,156 AFTER fast
resolve, BEFORE repair. Full HDR equality must prove actual overwrite; readback
must observe exact forced row/readiness0/normalflag1, not vacuous skipped rows.
Other solar states/viewport not admitted by QA arm. Positive consumer controls
are not substitutes for full fallback/all-state acceptance.

Full child12012/session20303 LIVE at .air-agents/atmosphere-horizon-repair-full-20261112.
Poll SAMEowner; no otherGPU jobs. Pending actual image/repair and fullcost gates.

Source-only factory: `tools/helpers/atmosphere-horizon-repair-stages.mjs` exports
`buildAtmosphereHorizonRepairStages(source,{selector})`, returning gather, query,
fastResolve, repair (entrypoints atmosphereMain except query's
qaAtmosphereScalarQueries),32-byte control and64-byte records. Original source
SHA256 is pinned to2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5.
Existing factories and renderer are not edited or registered.

## Contract

Mandatory ordered passes per tile: gather -> canonical scalar query -> fastResolve
-> canonical whole-pixel repair -> output acceptance/next tile. Gather writes only
throwaway color. Fast/repair both read ORIGINAL immutable fxTemp/G-buffer/scene.
No display, readback acceptance or subsequent consumer may see provisional output.

Only mono full-view uniforms matching target dimensions and zero eye offset are
supported. Host must admit exact viewport, nonzero epoch, valid disjoint tile
coverage and <=4096 records; tilePixels*12 must fit capacity. Epoch owns immutable
scene resources, render origin, graph and input textures across all four passes.
Reset header/counters per tile; a repeated tile/generation needs fresh records or
a new epoch. Keep packed attempts/fallback counts below16-bit per-tile limits.
Malformed viewport or uncovered pixels are NOT recovered by this source factory;
host must reject admission and use canonical rendering.

Gather/fast enforce the exact pinned horizon predicate:
abs(dot(normalize(Sun),normalize(camera-body)))<0.1. Outside it the HOST selects
the unchanged canonical pipeline. Fast specialization retains the exact bounded
integration expression, removes non-horizon/non-primary branches, and removes
traceBody blocks only from the two functions whose admitted calls pass false.
Reachability pruning then rejects any retained canonical terrain solver closure.
Analytic atmosphere shell intersections remain; these are not terrain queries.

Before any gather rays, each pixel initializes its baseSlot=localIndex*12 record:
normal-f32 origin.w=0, typed pixel identity/epoch, invalid query magic. This covers
zero-request pixels. Publishing the live first ray may replace the record but
keeps flag0 and current pixel/epoch. Query does not write origin.w. Fast lookup
failure sets only base origin.w=1 and returns provisional0; fallback statistics
remain counted once. Repair skips ONLY a current pixel/epoch marker with exact
flag0; otherwise it recomputes the entire original atmosphereMain result. Repair
contains byte-exact original canonical helper functions, no gather publisher and
no post-gather metadata writes. No subnormal-float metadata encoding is used.

## Verification And Limits

```text
node --test tests/atmosphere-horizon-repair-stages.test.mjs
```

Six source/CPU-reasoning tests pass: absent fast solver closure, exact canonical
repair helpers, zero-request initialization placement, normal flag/provenance,
source drift rejection, and marker lifetime controls. No WGSL compilation, GPU
dispatch, HDR equivalence, negative fallback execution, preparation-time reduction
or runtime acceptance is claimed. Returning cached -1 preserves legacy behavior;
it is not a certified visibility proof. Candidate remains OFF and uncommitted.
