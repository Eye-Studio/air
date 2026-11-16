# Rocket browser preparation follow-up

Read-only observations from the existing Chrome QA tab on source HTTPS4196,
after the retirement-scope fix. No other tab or GPU workload was changed.
These are visible HUD/log observations, not a retained full-frame benchmark.

## Correction to the initial CPU hypothesis

The two-frame startup spike did not persist. At 54 samples CPU total median
was 5.65 ms, physics 2.05 ms, camera-relief 0.10 ms. At the later 120-sample
window these were 3.30 / 1.00 / 0.10 ms respectively. Do not optimize physics
on the premise that the earlier 215 ms median is steady-state cost.

The render target was 788x559, display1577x1119, scale2, single-point-v3 active,
dual-point upgrade queued. RAF median remained about1004 ms even while the
HUD reported visible and later focused. Full GPU median65.73 ms included a
mixed preview/final preparation window, not a completed steady cohort.
Concurrent nvidia-smi reported P8, graphics420MHz, memory405MHz, utilization0%.
Neither this scheduling nor these clocks qualify ordinary game FPS.

## Actual preparation progress

Chrome logs recorded directLighting ready at68,661 ms, then
directSolarVisibility8,218 ms, directSolarLighting3,358 ms, directCompose45 ms,
specularPrepare53 ms and specularExpand6,360 ms. SpecularLighting was the next
pending leaf. This confirms long preparation rather than an indefinitely
stuck directLighting operation. No unchanged shader compilation was restarted.

Read-only source review identified an existing compatibility barrier:
`localEmitterDemand` rejects `progressiveCore` in
`rhi/webgpu-pro-pipelines.js`. The absence source/variant owner already exists;
do not create another primitive or remove the guard without auditing frame
publication, preparation and cancellation. The previous absence full-RHI
qualification still failed its warm-max cost gate and took about95s to first
submit; see `local-emitter-rhi-result-2026-11-12.md`. This is an integration
lead, not permission for default activation or an unchanged GPU rerun.

## Combined publication audit

Independent source review found that removing the compatibility guard alone
would fail: progressive construction has only trace/preview/output, whereas
the eager emitter initialization near factory line1204 calls beginFrame with
an empty required Direct-pass set, rejected by the existing variant owner.

The integration must defer emitter initialization until core leaves are
prepared, bypass emitter resolution for preview, and publish complete core
and bank-matched emitter handles together at a real-frame boundary. Compiler
completion is not publication. Pending ON variants require complete OFF
handles plus effective OFF uniforms; generated/stereo views must reuse the
same snapshot. Late optional leaves, bank switches and abort/drain ownership
must remain guarded. Existing progressive-core and emitter-owner suites test
these independently; combined transition coverage is missing. This is the
next implementation boundary, not another isolated shader primitive.
