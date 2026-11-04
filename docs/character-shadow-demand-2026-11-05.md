# Character Shadow Producer Demand

## Actual Change

`engine/render/reflection-demand.js` exports `needsCharacterShadow(frame)`:
retain the full producer unless packed global shadows are explicitly disabled
and `needsIndirect(frame)` is false. Unknown shadow flags retain work. The
existing f32 line-count and solver policy remains the sole indirect predicate.

`env/browser/app.js` consults this before CPU BVH refit or GPU refit input
preparation. Light packing occurs later, so this early host call passes zero
line lights: every path-mode frame conservatively retains the producer.
The optional shared GPU skin pose also retains its required refit producer.
Absent policy retains prior behavior. Sphere/capsules, raster skinning and
the independent legacy ray subset are untouched. Packets start null each frame;
scene packing resets representation metadata before optional BVH publication.

This does not simplify the actor, replace its real shadow or change WGSL.
Default enabled shadows retain exactly the old producer path. Native producer
demand has not been changed; this is a browser host scheduling fix, not parity
or a remedy for the primary enabled-feature Earth GPU bottleneck.

## Tests And Review

Gibbs audited all shader BVH callers, implemented only the shared predicate and
its tests, then independently reviewed coordinator host changes without blocking
findings. Path indirect sunlight was the important consumer that ignores the
global shadow toggle; a shadow-only predicate would have been incorrect.

Full `npm test` before the final additional sequential-packing test:
3398 total, 3343 passed, 55 skipped, 0 failed, 62311.1827 ms.
Final focused suite (including that extra test): 11 passed, 0 failed, 135.0721 ms.
The sequential CPU/GPU ON/OFF/ON test uses the same frame and scene-buffer owner,
checks negative-node tags reset on OFF and verifies full CPU upload on re-entry.
Other tests preserve path GI, missing-policy fallback, shared GPU pose dependency,
ray subsets, f32 thresholds and unknown input conservatism.

## Actual Browser Checks And Limits

Existing Chrome4 QA tab1570324723, existing HTTPS server16564; no new server or
terminal window. Code-only candidate under
`/tests/character-shadow-demand-20261105-v1/` assembled the current135 classic
scripts with production-style esbuild minification. Bundle SHA-256:
`c86af9b524ffcc23a3994175a3395ddcda4595e241d257dbabcc02ea77f4328f`.
Existing hashed character module/CSS/assets were borrowed, not recooked.

Ordinary Earth/CPU producer/analytical shadows/ray mode loaded. UI shadows OFF:
after76 disabled samples, the CPU BVH rolling median reached0.00ms and GPU-input
subset remained0.00ms. This is evidence of skipped preparation, not a paired
whole-frame speedup; the120-sample window still included old enabled samples.
Switching to path with shadows OFF retained CPU BVH work (3.80ms rolling median
later, with the OFF-only sample counter no longer advancing). Restoring ray and
shadows ON also retained it. Console error query returned[] after transitions.
Path's indirect pass actually reached ready. No full-HDR equivalence gate or
near/far/moving/native performance acceptance is claimed.

The local tab mostly ran at~1Hz despite visible/focus DOM flags. Attempting native
window activation was stopped by Computer Use URL-policy confidence, so no
foreground or GPU speedup claim can be made from these samples. Subsequent
DOM-only inspection/control worked in the next turn; no native-input workaround.

Separately, the unchanged public Earth run reached core/reflections ready. Its
last120 rolling GPU samples showed24.18ms median, with Direct6.82ms,
Specular4.72ms and aerial produce/resolve3.41/3.28ms; separate medians are not
additive and this is not matched A/B or cross-machine FPS. Public compile logs
recorded SpecularSolar55.608s in that load. The small producer-demand fix does
not solve that compilation or enabled-feature cost. The scene was returned to
menu before local testing to avoid two live browser workloads.
