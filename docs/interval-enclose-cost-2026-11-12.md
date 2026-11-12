# Interval enclosure simplification (OFF)

## Source Finding

`tools/wgsl-call-cost.mjs` counts reachable syntactic callsites with multiplicity,
not compiler IR. The archived cover-point stage has33functions/28155bytes but
7375 expanded function instances,1162150 expanded function bytes. Mutually
exclusive branches are counted together, loops once; these are not instructions.

Independent review identified redundant Hull validation inside `airIvEnclose`.
Finite ordered inputs map through `airIvComputed` to valid intervals whose lower
and upper endpoints are monotone. This includes both signed zeros (mapped to
[-minNormal,+minNormal]), positive/negative subnormals and extreme finite values.
Therefore Hull(lower,upper) has endpoints lower.x and upper.y. Replacing only
that expression preserves the existing expansion, overflow and FTZ checks.

`tools/compact-interval-enclose.mjs` applies this OFF transformation, pinning
actual comment-masked function bodies for all proof/expansion dependencies.
Dependency drift or comments substituting for guards reject. Static instance
count becomes6407/1026993bytes. Default canonical core remains unchanged.

## GPU Evidence

Opt in with `AIR_RELIEF_COMPACT_ENCLOSE=1` for
`tools/relief-cover-refine-gpu.mjs`. Actual child22652 exited0 in33.396s on
RTX3060Ti/D3D12. All five2461-row batches are byte-exact against prior coarse
and merged records;819refined/1642skipped, poison control passes,13resources
destroyed, no errors. Eight GPU modules differ only by the one substitution.

Whole ten-pass intervals:1.6384,1.6384,2.162688,1.572864,2.097152ms.
Eight pipeline API preparation times sum31.875883s versus prior40.295455s.
Runs are sequential, not randomized/paired; live Chrome workload was untouched.
Do not attribute the full runtime difference to this substitution or claim FPS,
cold-cache startup, production/native/mobile acceptance. Preparation still takes
seconds per pipeline, so startup requirement remains OPEN.

Raw204852-byte archive: `docs/evidence/relief-compact-enclose-20261112`, SHA256
`93f3588269a8920e37c494f4d388c924ec65b11a1e1e4d4732db7842f13a432f`.
Seven focused tests cover static graph accounting, boundary controls, source
drift, archived GPU module identity, raw results, poison and timing totals.
The transform's stricter dependency pins were added after capture; archived
GPU source remains identical, revalidated offline. No production activation.

Next acceptance needs paired compile/runtime comparison and canonical graph
integration; this component result does not resolve ordinary Rocket3FPS.
