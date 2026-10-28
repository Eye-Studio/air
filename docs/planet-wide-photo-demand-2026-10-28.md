# Wide Planetary Photo Demand

SUPERSEDED: budget-only256 FAILED ordinary composed actor+camera acceptance.
See docs/planet-local-query-field-2026-10-28.md. The single-field evidence below
is historical and insufficient; do not promote bcac/989 as a completed fix.

## Reproduction And Correction

Ordinary local Earth with diagnostic hostb701 reached six photographic layers
and photos=idle at23mm/FOV55. Changing the existing camera control to FOV120
(7mm) replaced detail with the NASA parent, without active photo IO or a visible
retry fault. The live renderer later reached reflections ready before leaving
through its menu; no compiler was interrupted. This is distinct from public322
remaining loading, whose exact stage is still under investigation.

Read-only `node tools/verify-relief-view-demand.mjs` reproduces this demand loss
with actual SHA-verified ETOPO and GLO30 region16/4270/992, camera27.9881/86.925,
datum12000m and FOV120/aspect1.3. A conservative published slope bound makes one
corner exceed192sphere-tracing steps: footprint=null, so the host disables the
whole detailed photographic layer. The production default now uses the already
supported maximum256steps. All nine rays converge, yielding bounds and a real
WorldCover photographic plan, not an added surface. Actual-source.json records
499samples/one unresolved old partial query versus1412samples/zero unresolved
for the complete new footprint; these are different amounts of completed work,
not a speedup comparison. Actual planned zoom10 has two fine/two coarse keys.

The change retains192 as an explicit caller override,256hard cap,16exact-ray
memo entries,30km range,5cm residual tolerance and first-root safety. Unchanged
views still reuse samples. Very steep or grazing rays can still exhaust the
bounded query; this is not universal horizon-footprint support or a replacement
for future certified local bounds. No shader/GPU pass or terrain mesh changes.

## Verification Boundary

The deterministic regression FAILS on the old default and PASSES on256. Focused
37PASS; final full suite2243total/2242PASS/1skip/0fail,56692ms. Module esbuild
assembly PASS. Actual source reproduction and geographic photo-plan recovery
PASS. Ordinary new-source image, public delivery/image and CPU/FPS cost remain
OPEN; the still-live ordinary publicb701 run does not contain this256change.

Diagnostic releaseb701 Deploy40623974406/build122604389225/deploy122605565254
TERMINATED SUCCESS; exact public HTTPS revision/bundles/UI verified, builtAt
03:00:56.710Z/appfcf4cf89ff. It adds phases only, not this demand correction.
Same browser tab now runs that public ordinary scene. Preserve its live shader
compiler and inspect photos=stage before replacing it. No new server/terminal/
native instance, security setting or extra Telegram test was introduced.

## Independent Review And Runtime Follow-up

Codex validator Hume independently reviewed only the budget change, regression
and actual-data probe: no concrete correctness defect found. It flagged the
33% worst-case per-ray increase and missing independent geographic accuracy
checks. The flat-field regression now compares all four footprint bounds with
an analytic elevated sphere to1e-6degree; actual-source probe verifies nine
footprint samples against fine requested tiles, not merely a non-null plan.
The reviewer ran8focused tests and the source probe; no browser/full-suite/build
or file edits were delegated, and the worker is closed.

`node tools/verify-relief-view-demand.mjs --measure` checks72distinct moving
positions (0.1m/frame), discards8warmup timings and records64CPU queries. The
first execution measured median0.328ms/p95 0.504ms, zero unresolved rays and
16memo entries. Saved moving-cpu.json is a separate actual execution. This
isolated Node measurement is not browser CPU, GPU or FPS acceptance.

Normal local bcacbc58 build completed137.4s/app51474fa059; no GPU source was
changed by the demand fix. The current publicb701 ordinary run reached GLO30
camera active at FOV120 but settled to NASA/idle. Without reload or compiler
interruption, selecting FOV55 caused partial1/6 then complete6/6 real photos,
LOD12/9.54m, photos=idle, errors[]. Saved public-b701-six-photos image/AX prove
photographs on the continuous radial terrain, NOT a separate plane. Nodata/
softness still fail final quality. Reflections remained compiling at capture,
so this does not accept full ready performance. The old322 indefinite loading
did not reproduce in this publicb701 trial; no independent IO fix is claimed.
