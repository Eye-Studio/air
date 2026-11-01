# Bounded Imagery Footprint Planning

## Runtime Change

`engine/world.js::createSurfaceViewDetailSampler` owns one scene-local IO hint.
Browser `env/browser/app.js` uses it ONLY around the existing15-ray
surfaceViewDetailInterest call before planetImagery.update. Default interval
100ms; requests between ticks reuse the deeply frozen result, including null.
The deadline is based on the last successful query, not the last request.

Body centre/reference radii, data-query identity, FOV, aspect, basis lengths,
clock reversal, reset, camera displacement greater than max(1m,10% of the last
near hit distance), or a basis direction dot below .99 (~8.11deg) refresh
immediately. Small moving views refresh within100ms. Invalid inputs reject even
when cached; failed queries do not replace the last valid result and retry.
The cache is owned by createSceneScope, not a process-global world singleton.

Unchanged: centre camera-relief interest, camera/actor contacts, Jolt collision,
GPU height field/intersections, material images, tile planner limits/coverage,
existing acquisition/storage, all shader formulas and feature settings.
This is shared world-layer scheduling with an injected frame clock; no browser
timer, new worker, shader or GPU resource. Rust does not currently call this JS
world API; this change alone does not claim native data-owner parity.

## Evidence

Independent Fermat22focused tests:100Hz repeated and small-moving requests cause
10queries/150rays per second instead of100queries/1500rays. Exact fresh-query
outputs and immediate invalidations, null/clock/reset/failure ownership covered.
Actual imagery-host tests execute the real sampler with foreground/coarse-sky
admission unchanged. Test harness gained scene sampler/time, not a fake output.

Candidate full2992checks:2966PASS26skip0fail81.398s. This includes research
diagnostic tests absent from clean main; do not claim the same test count for a
later cherry-picked release. Earlier failed host harness log retained separately.
An initial coordinator parenthesis typo was caught/fixed before the final run.

Logs under docs/evidence/imagery-view-sampler-2026-11-02. public-before.png is
the UNCHANGED dc851dcf public scene, NOT a candidate image. Public errors absent,
existing FBX warnings retained. Its1Hz scheduling/variable clocks are not FPS or
a controlled A/B measurement. Public scene returned to menu before local work.

## Actual CPU Component Cost

tools/benchmark-imagery-view-sampler.mjs verifies the pinned ETOPO overview SHA
and executes the real f64 view-ray query plus world-detail planner.600moving
100Hz requests over six simulated seconds, two warmup arms and six alternating
AB/BA pairs. Canonical9000ray calls versus sampled900,60planner queries. Every
fresh sampled result is exactly the corresponding canonical JSON result.
Median total CPU work67.667ms versus9.83925ms (-85.46%). Raw pairs and query/
field/memo counts retained in etopo-moving-cpu.json. This is the ETOPO parent,
NOT the complete resident Copernicus field, an application frame or game FPS.

Production bundle build completed117.7s; exact hashed module/app staged on the
existing local server. Scene initialized the sampler/terrain, but fixed QA's
full reflection warmup remains pending. There is no candidate full scene/camera/
imagery-image acceptance yet. Public delivery still needs its own evidence.
No claim that this cures GPU Expand/Solar cost or shader startup. Continue goal.
