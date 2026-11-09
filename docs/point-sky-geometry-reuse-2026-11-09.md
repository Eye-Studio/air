# Exact point-sky geometry lifetime

## Shared Implementation

`engine/render/point-sky-geometry-key.mjs` validates actual pruned gather/root
sources, resources and vec4 frame layout before creating a privately branded
program token. The closed read contract permits only camPosFov, bodyCenterRadius
and characterParams from G0. Unknown uniform reads, aliases, binding/layout
drift, nonfinite/mutable malformed inputs and forged tokens reject.

An identity snapshots all bits of conservative full vectors at words4..7,
56..59 and88..91, all16 config words, all F64 render-origin bits, table size,
same program token and immutable terrain/relief epoch identities. It preserves
negative zero; there is no epsilon or rounded world-coordinate key. Source
inspection distinguishes canonical local barycentric `u` from global uniforms.
Sun/atmosphere/cloud/time/basis-only changes do not affect these geometry reads.
This dependency fact is not physically complete cloud-lighting acceptance.

`rhi/webgpu-point-sky-producer.mjs` is the reusable GPU owner, not just a timing
tool. Explicit `prepare()` serializes/deduplicates the four unique pipelines;
`encode()` never starts compilation or awaits GPU completion. Default limits
are two geometry entries and three frame slots. Geometry keeps exact reference
uniform/config/first-query buffers; each frame has independent current Sun/
atmosphere uniform, volume queries/results and phase-free output. No large
terrain/relief storage copy or coordinate rebase is introduced.

Only an identical key AND identical borrowed GPU buffer objects reuse roots.
New camera reference, config, F64 origin, storage epoch or buffer rebuilds.
New unsubmitted geometry is usable only later in the same encoder; after submit,
queue order permits later encoders without a CPU fence. Completion pins all
resources; saturation returns null for canonical fallback. Discarded prefixes
rebuild rather than becoming ready. Invalid submit attempts remain discardable.
Failed fences quarantine until device loss. Disposal drains live tickets and
never destroys borrowed scene buffers. Returned field views are for the current
submission, not an unlimited persistent-radiance lease.

The host must issue a new immutable epoch on EVERY terrain/relief byte mutation,
keep borrowed storage valid while referenced, supply a validated orthonormal
config, own submission/error scopes and consume the returned view in order.
Source keys do not hash GPU data or replace central GPU-error handling.
`reuseGeometry:false` is the full-rebuild diagnostic control.

## Actual Evidence

`tools/point-sky-reuse-gpu.mjs` runs the real owner twice against shared kernels:
full prefix/radiance before, reused geometry/current radiance, full return.
Sixteen Sun directions/intensities compare all3 raw images byte-for-byte.
Two further controls show exact2x raw HDR RGB with doubled current intensity.
Five camera/config/epoch/GPU-buffer/F64-origin controls force geometry rebuilds
and still match the full reference. All23 A/B/A records and timing bytes remain
in `docs/evidence/point-sky-reuse-20261109/`.

Owned D3D12 child18580 exited0 in7.881s. Root compilation was shared between
owners. After64 declared warm executions,14/16 pairs pass5% stationarity gates;
whole-window reference trend1.5625%. Median cached/reference ratio0.07720;
median reference2.097152ms, cached stable-pair median0.16384ms. These spans
include owner GPU resets, graph work and inspection, but exclude compile, CPU
encoding/uploads, readback and ordinary scene rendering. This is a component
result for fixed geometry, NOT a13x game-FPS claim or a cold-start guarantee.

The cached owner built6 geometry entries across warmup and invalidation controls,
reused81 times, and stayed at2 cached entries/1 frame slot. Both owners disposed
with zero entries, slots, live tickets, pending encoders or errors.

The initial short-warmup run exited0 and matched numerically but FAILED timing:
control trend3.4189 despite13 locally stable pairs. Preserve it separately in
`docs/evidence/point-sky-reuse-unstable-20261109/`; do not quote its ratio as
accepted. The later64-warmup gate was not weakened to hide this failure.

Validation: pure key8tests and owner5tests; complete Node suite5566PASS/38skip/
0fail118.910s, then15focused key/owner/archive testsPASS. Independent source
review found no actionable owner defect. No current frontend build, ordinary
browser, moving-scene FPS, native graph or new spatial-domain qualification.

## Next Gate

Connect epochs to actual scene-buffer uploads and the central compiler/lifecycle,
then qualify the field's global-relief spatial interpolation at real receivers
before scene activation. Exact cache hits currently exclude camera-reference
or residency changes; moving frames rebuild, never silently reuse old geometry.
Existing spherical admission is not global-relief/cloud qualification.
Public remains38d29799d; full world/water/optics/native/XR goal stays active.
