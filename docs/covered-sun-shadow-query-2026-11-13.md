# Covered Sun Shadow Query

Host packet adapter: `engine/render/atmosphere-shadow-map-receiver.mjs` reuses
the144B static receiver packing only for a frozen host-declared complete Sun-ray
caster domain with matching opaque geometry/Sun generation identities. Missing,
incomplete or stale coverage yields disabled identity packet without reading
transforms. The producer still owns the actual completeness proof; frozen tokens
do not establish it. Two CPU tests cover stale/missing/malformed admission,
private snapshots and F64 anchor subtraction at1e12. No ordinary registration.

Optional atmospheric consumer now exists in
`shaders/webgpu/atmosphere-shadow-map.mjs`: withAtmosphereShadowMap clones only
the finite primary segment integrator and redirects its resolved-surface call.
Original sky/optical/segment functions remain unchanged. Mapped visibility scales
solar scatter only; Beer transmission/density/quadrature are unchanged. Unknown
coverage or invalid/nonaffine local transform invokes original solar query;
fully blocked map skips optical-depth work, fractional PCF scales unoccluded
solar scattering. New group defaults2 and must be unused;144B frame plus depth
view use existing compute-visible shadow entries. Host must still authenticate
complete caster domain, Sun/scene generation and origin frame. It is not
registered in ordinary RHI; no speed/quality/default promotion.
Two source-contract/Naga tests pass on actual assembled RGB atmospheric module.
Full consumer GPU numerical fixture and resource/pipeline integration remain next.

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

Actual follow-up: `tools/covered-sun-shadow-gpu.mjs` completed exit0 on RTX3060Ti
in640ms. Real depth32float map clears to0.5; a raster depth draw fills its left
half with0.25. Sixteen compute queries cover lit/blocked on both halves, a0.5PCF
boundary, all borders, outside/near/far, incomplete domain, negative/NaNbias and
NaNposition. All outputs exact to expected; two sentinel outputs untouched;
no validation/uncaptured errors. Archive
`docs/evidence/covered-sun-shadow-20261113/gpu.zip` retains source, full module,
raw input/output and report. CPU replay authenticates current shader and every
result. This does not certify real terrain caster completeness, atmospheric
integration or speed. Chrome132696 was restored to scene menu before GPU work;
other tabs were untouched. Original Naga/GPU-not-run note above is historical.
