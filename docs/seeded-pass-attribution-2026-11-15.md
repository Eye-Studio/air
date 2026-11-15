# Seeded terrain primary cost attribution

Status: diagnostic evidence, not a game FPS fix or full-RHI performance gate.
No default activation or deployment. Prior full-RHI non-acceptance is unchanged.

## Method And Limits

`tools/helpers/seeded-pass-attribution.mjs` observes successfully created
covered/fallback pipelines by actual entrypoint and splits the owner's combined
compute pass into two timestampable passes. It replays the exact three bind
groups and dispatch dimensions, refusing unknown pipelines, reordered/missing
dispatches and unsupported dynamic offsets. Owner implementation is unchanged.
Additional pass boundaries are part of this diagnostic, not free performance.

`tools/raster-seed-owner-gpu.mjs` attribution mode requests timestamp-query,
uses the same real composed-v4 field, frustum tile and view, and alternates24
canonical/seeded measurement pairs after8warm pairs. First three capture runs
also preserve canonical fallback and complete G-buffer checks. Raster, clear,
metadata upload, readback, lighting and atmosphere are OUTSIDE these compute
timestamps. Objects are explicitly disabled and textures are white controls.
Do not substitute this terrain-only experiment for the full Rocket benchmark.

## Actual Result

D3D12 child29852 exits0 after23875.7313ms whole-process time, no errors. Final
buffers are bit-identical to the previous frustum primary archive. Across24
measured samples per stage, median compute time is canonical4.980736ms,
covered .065536ms, fallback4.521984ms. Timestamp quantization is visible:
covered samples include zero and .065536ms; these are not zero-cost claims.

Fallback accounts for about98.6% of the two median seeded compute durations.
Thus high local raster coverage did NOT remove most terrain query cost in this
view. This supports investigating the remaining uncovered/distant cohort; it
does not prove which individual rays are expensive or establish a whole-frame
speedup. Do not spend the next iteration optimizing the already-small covered
stage or repeat this unchanged attribution probe.

Archive `docs/evidence/seeded-pass-attribution-20261115.zip`, SHA256
`fe2ec9198e4dae508418cbf81268c04b11682ff4d8b9227f142fac37bb6eed5a`.
Inherited canonical/source/field bytes use explicit checked parent SHA refs.
Raw u64 timestamp strings, per-sample durations, observer source and changed
geometry/output are retained. Two evidence tests and three observer tests pass.

## Next Exact-Replay Requirement

Independent API audit found the full-RHI archive lacks original packed object
and local terrain buffers; metadata alone is not an exact replay. The authored
scene has31 spheres and13 boxes. To preserve them, use the existing
EngineWebGPUSceneBuffers.createWebGPUSceneBuffers factory via headless host
registration WITHOUT calling host.create (no full renderer compilation),
uploadGlobalRelief, then setScene(frame,input.packet). This requires rebuilding
the live fixture/point frame or capturing the original owner-produced bytes.
setScene updates counts on frame; archived input-settings.frame counts alone
must not replace the actual encoded496B uniforms. Version4 requires its matching
64-float globalReliefPointFrame. Never silently fill active object slots with
zeros, invent a patch from metadata, or call the terrain-only timings full-RHI.
