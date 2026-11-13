# Covered Sun Shadow Query

Optional shader helper only; not registered in atmosphere or ordinary runtime.
`createCoveredStaticSunShadowLookupWGSL` in static-sun-shadow.mjs retains the
existing surface lookup verbatim and adds a result (known,visibility). Outside
the complete caster domain, invalid projection/depth/bias, degenerate depth
scale, tiny map or any missing bilinear tap returns unknown=(0,1). A consumer
must run its original query for unknown; the second component alone is not an
occlusion result. Existing surface helper still uses its original border policy.

The caller must separately establish full upstream Sun-ray caster coverage and
matching geometry/Sun generations. Receiver-in-map alone does not certify it.
This helper cannot silently replace planet visibility or certify map accuracy.
Bias and finite-resolution PCF remain approximations, not exact ray visibility.
No new bindings or pipeline are created. Two CPU source-contract tests pass;
Naga/GPU/image/cost not run because the ordinary Chrome Rocket is active.
Next gate is a real complete-domain depth-map fixture with outside/edge fallback,
then an optional atmospheric receiver and full-frame quality/cost comparison.
