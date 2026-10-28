# Wide Planetary Photo Demand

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
