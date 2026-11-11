# Retained Specular Pair Qualification

**GPU cost gate FAILS. Candidate remains OFF; browser3FPS is not fixed.**

Later [six-stage batch](rocket-specular-shadow-batch-2026-11-11.md) reduces the
median gap to at most2.35%, with exact60images, but still fails state9P95. V4 is
retained history, not the current implementation target; no unchanged rerun.

## Actual Workload And Ownership

`tools/rocket-rhi-frame-gpu.mjs` adds the strict opt-in
`AIR_ROCKET_SPECULAR_RETAINED_PAIR=1` alongside the existing UI/pair-field/light
control flags. Selected candidate96556e80d is unchanged. Two actual RHI owners
stay alive throughout ABBAAB: reference,candidate,candidate,reference,reference,
candidate. Each executes all ten original light states,40frames/state with12warm
excluded. That is2400paired frames/1680measured,84measured per variant/state.
Real Copernicus field, Rocket mesh, frozen poses and display1024x640/render512x320
are retained. This is not browser RAF, live streaming/physics or native parity.

Production document sessions deliberately remain exclusive. QA-only
`tools/helpers/retained-pair-lease.mjs` uses TWO official exclusive factory
instances and ONE immutable pipeline cache. The GPU port requests one actual
device, lends that same object once to the second factory, and verifies object
identity, descriptor equality and both original fence/release lifecycles.
No production session guard is weakened. Both RHI owners have private canvases,
buffers and textures. The shared static Rocket-flight snapshot is not stepped.

`retained-resource-budget.mjs` fails before allocation beyond2GiB logical buffer/
texture descriptor bytes, accounts mips/layers/samples, and tracks explicit
destruction. Driver padding/pipeline memory/residency and CPU decode memory are
EXCLUDED; do not call this an actual VRAM measurement.

## Hardware Result

RTX3060Ti/D3D12 owner8248 terminal0,514.2439544s, no deadline/GPU errors/texture
warnings. One physical device request/one borrowed return,21pipeline entries,
9hits/pending0. Peak logical bytes1,054,464,896. Both owners drained; all195tracked
buffers/textures destroyed,0live bytes before the final physical device destroy.
All60retained raw images exactly match each other per state AND the independent
earlier canonical ten-state control. Active-vs-idle changes369754pixels.

| State | Reference Median / P95 ms | Candidate Median / P95 ms |
| --- | --- | --- |
|8lines hard, headlamp25|77.398016 /78.577664|85.000192 /86.966272|
|4lines hard, headlamp25|47.382528 /48.627712|51.314688 /52.953088|
|4lines Poisson1, headlamp25|70.909952 /72.024064|74.186752 /75.890688|
|4lines sampled2, headlamp0|128.385024 /130.220032|132.448256 /134.479872|

Hard8 median+9.82%/P95+10.68%; hard4+8.30%/+8.89%. Poisson1 P95+5.37% also
fails the unchanged5% gate. No rounding, best-cohort selection or unchanged retry.
External user-tab GPU load is not excluded; the all-state paired failure is
retained, not replaced with a favorable sequential run.

Hard8 pass medians: Primary6.291456ms both; Direct66.912256->67.239936ms;
Specular0.851968->8.257536ms. CPU encode1.3545->1.8015ms. These pass medians are
NOT summed to derive full-frame percentiles. The changed Specular work is the
measured main regression region, rather than assumed terrain streaming.
The canonical Direct sampled-light workload remains expensive independently.

## Verification And Next Work

`rocket-specular-retained-evidence.mjs` validates actual leases/cache/budget,
six-cohort order, all60poses/outputs, readiness, all raw timings and allocation
counters, CPU staging bits,84sample aggregates, full-frame GPU median/P95 and
separate pass statistics. `promotionAccepted` stays false even for a future
narrow timing pass; character-present/browser/native gates are separate.

The selected `FrameUniforms` ABI is31vec4f=124words. The first verifier wrongly
assumed128from an overallocated diagnostic unit-test fixture; inspection of the
captured real header and RHI allocation corrected the verifier to EXACTLY124.
No GPU rerun or changed capture was used to hide this. Tests authenticate both
source declarations and all60real124word snapshots. These are CPU staging bits,
not a claim of separate GPU uniform readback.

Case`retained-v4` in the existing pinned-parent CAS archive retains all raw
sources/receipts/fields/images and helper code. `retained-comparison.json` is
recomputed by `tests/rocket-specular-retained-capture.test.mjs`, including negative
device/order/ABI/readiness/allocation/sample/lifetime cases. Focused helper,
existing-session, Naga and all capture checks:47pass/0skip/0fail. No frontend or
native build/deployment was run for these QA-only changes. User tabs untouched.

Next bounded implementation should avoid querying all pixels for every emitter:
compact eligible reflected receivers, or otherwise batch/omit genuinely empty
query work while preserving canonical origins/samples/geometry and write
ownership. The current hard-light schedule derives92versus20stage dispatches
for four256px tiles (parameter buffers1024B at256B alignment); this is source/
resource-derived, NOT an API-dispatch counter or proof that dispatch alone causes
the GPU gap. Do not merely raise the gate, enable the failed candidate, or rerun
the unchanged paired workload. Full original goal remains active.
