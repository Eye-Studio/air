# Actual Atmosphere Terrain Query Samples

## Protocol

The delivered horizon counter capture proves174572queries each reach1024
iterations, not that they all return the final miss or advance correctly.
This follow-up captures a bounded actual-ray fixture rather than changing
terrain visibility or repeating the same timing experiment.

`AIR_ATMOSPHERE_QUERY_SAMPLES=1` requires the prior explicit counter mode.
The SAME delivered bounded atmosphere shader is replayed with counters plus
sample logging. A deterministic16x16 pixel grid captures up to12 relief query
records per invocation,3072records maximum,128B each. Writes are disjoint by
pixel/query ordinal. Unused records retain a known deadbeef poison; valid
records have a fixed magic word and source-verified ordinal/pixel coordinates.

Capture ray origin/direction/min/max, initial/final t/f, initial/final trace
data, iterations/retries/nonprogress and every return class. The original
arithmetic, branches, return values and HDR stores remain unchanged. Full
reference/instrumented HDR must be byte-exact before interpreting records.

The additional storage buffer keeps the standard eight-storage-buffer device
contract. One sample buffer and one MAP_READ buffer are owned by the existing
comparison helper; copied on the same encoder and destroyed in its finally.
The actual496B frame UBO upload associated with the bound scene group is also
captured, not reconstructed from presumed UI values. Preserve the full v4 field
and shader source so later standalone query replay need not rebuild the scene.

This is work/correctness attribution only, not an optimization or a GPU-time
measurement. No production allocator, density, DEM or shadow settings change.
No application browser tabs or protection settings are touched.

## Result

Initial capture25144/session82982 terminated1 after301.847s before dispatch:
Dawn rejects constant-expression bitcast NaN f32 arguments at early return
logging sites. Existing game arithmetic was not changed; failure is diagnostic.
Raw failure retained in `.air-agents/atmosphere-query-samples-gpu-20261111`.

Early-return unavailable t/f now use finite sentinel -1e30. Unwritten raw u32
rows retain quiet-NaN bits without forming an illegal f32 constant. An initial
isolated preflight24984 failed on requesting default4 storage textures rather
than the scene's8 contract; corrected preflight28948 terminated0/23.857s with
actual pipeline compilation19.464s/no GPU errors. No dispatch or FPS claim.
Corrected full capture8268/session48272 terminated0/320.590s; no unchanged
scene retry was performed. All counter totals match the previous capture and
reference/instrumented HDR is byte-exact.

Independent replay review found fixed-capacity arrayLength semantics and possible
descriptor rebases. Selected source's capacity is20635844B, inferred rather
than observed by this capture. Independent CPU reconstruction matched both
128B frame blocks byte-for-byte for the fixed origin; this is not GPU readback.
Standalone replay must pad packet to selected capacity and compare complete
128B records, not just common -1 miss results. That validates sampled path
equivalence, not arbitrary new-ray root correctness.

## Actual Samples And Standalone Replay

273 records published; unused slots retain deadbeef poison. All273 return class9
(iterationLimit),279552 iterations total, zero retries/stagnations/backward
steps. Initial t=.01m; final t1077.86..2361.63m while interval end is about
274706..274773m. Initial field2.07..3.60m, final field1.19..3.60m. Thus these
sampled rays make positive progress but return miss long before certifying the
remaining interval. Do not extrapolate their return classes to every unlogged
query or treat the old renderer's miss as a ground-truth visibility reference.

Standalone replay20452 terminated0/4.120s, pipeline compilation2.672s, on RTX
3060Ti/DawnD3D12. It preserves ALL3072 raw128B slots (including poison),273 result
bits and actual496B UBO. All seven owned buffers destroyed/no GPU errors. It uses
the same instrumented query/field functions and the audited padded field. This
is a reusable actual-ray fixture; its wall time is not an engine FPS improvement.
Initial replay15952 failed in0.391s because WGSL reserves `meta`; corrected field
name `sampleInfo` changes only that harness ABI identifier, not physical inputs.

Archive `docs/evidence/atmosphere-query-samples-complete-20261111/`:13056368B,
SHA256 `a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e`.
Includes full field, captures/replay, failed NaN/limits/keyword cases and actual
successful pipeline preflight. Independent tests recompute sample classes,
poison/pixel indexing and full replay-record equality; data corruption rejects.
Earlier local archives omitting failed histories are not the tracked receipt.

Next use this fixture to qualify a composed-field envelope hierarchy and a
completed first-root/miss reference. Do not recompile the entire Rocket scene
for unchanged query-only tests, reduce the cap, or swap actor-only bounds into
overlapping fields. Real full-frame/image/terrain-occlusion gates still remain.

Independent final review verified273queries from40sampled pixels, all36 retained
functions byte-identical, and the complete393216B record buffer (273valid plus
2799poison slots). Positive-hit/boundary controls and completed-query reference
are still required before promoting a hierarchy; this all-limit sample is not
by itself a shadow-correctness acceptance set.
