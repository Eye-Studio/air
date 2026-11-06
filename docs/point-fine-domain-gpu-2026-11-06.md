# Point/Fine Domain Numerical GPU Gate

Successor decision: `docs/point-fine-real-cost-2026-11-06.md`. Actual retained
field/caller cost is REJECTED40..42%slower. The numerical results below remain
valid in their controlled scope; they do NOT justify RHI/runtime activation.

## Implementation

`tools/point-fine-domain-fixture.mjs` builds controlled synthetic fields through
the real global/fine/point factories, including a point window OUTSIDE the fine
window and a proper v4 actor/camera composition. This is not captured ETOPO/
Copernicus data or a scene image. Seventeen full-profile cases have eight queries
each; metadata-negative cases repeat geometry deliberately. The fused single-v3
profile has16cases; the unsupported v4 is tested separately by the full profile,
not coerced into v3 or silently dropped from the engine.

The CPU oracle first quantizes query origins/directions toF32, then uses F64
without renormalizing the quantized direction. It searches analytic radial-shell
intervals with a bounded2m scan and bisection of the first crossing. This is an
independent, smooth-fixture oracle, not a general proof for arbitrary terrain.
The domain-cap oracle independently maximizes direction-dot over each angular
rectangle and minimizes radial distance over the declared height interval.
It does not repeat the GPU sphere/plane/cone lower-bound formula.

`tools/export-point-fine-domain-gpu.mjs` exports hash-pinned LE-F32 packets,
queries, expected values and two WGSL modules. It refuses existing destinations.
Both modules come from current shared Specular builders and actual global relief
functions, pruned only for the explicit numerical entry. There are NO stub
radial/direction/coarse functions. Fusion's pruned canonical point-distance helper
is restored from its shared source solely for observation; actual fused tracing
continues using `pointFusionDistance`/`pointFusionField`.

`native/src/gfx/point_fine_domain_gpu_tests.rs::native_point_fine_domain_gpu`
is an opt-in ignored test. It uses production `write_uniforms`, `FrameState`,
`ViewState` and compiler selection, with the Earth radius/camera height explicitly
matched to the fixture. Local leaf paths and every input hash are checked before
GPU upload. A single offscreen device per run binds only reachable0/18/19/20.
Existing test-only validation/readback helpers are reused, not a second renderer.

## Actual Acceptance

RTX3060Ti: Vulkan621.14 and DX12/DXC SDK10.0.26100.0. Each backend passes:

| Profile | Cases | Queries Per Case | Retained Oracle Hits | Active Domain Witnesses |
| --- | ---: | ---: | ---: | ---: |
| Full / includes v4 fallback | 17 | 8 | 68 | 7 |
| Single-v3 fused | 16 | 8 | 64 | 7 |

Each case executes both canonical and routed programs twice, with ALL12 output
floats per query freshly poisoned and fully read back. Repeated program outputs
are byte-identical. Final four runs cover264dispatches/2112query-result records,
but these include repeated controls, not2112independent geographic rays.

For active optimized samples, `trace.xyz == domain.xyz` and `trace.w == 0` prove
the actual trace caller consumes the certificate, not just an unused helper.
The cap must be no greater than independent distance to the union of fine/point
root-support volumes plus the predeclared2m F32 allowance. Bounds remain within
the owning declared parent. The near-point sample lies inside its broad sphere
but outside its angular grid, exercising fusion's second parent branch too.

Every reported hit matches the F64 first-root oracle within predeclared
tolerance, and its actual profile field residual is separately bounded.
Normal rays use2m parameter tolerance; the modest-grazing case uses its declared
stopping-tolerance/incidence budget, bounded below100m. Tolerances were fixed
BEFORE GPU execution, not enlarged to pass a failed result. No oracle hit is
lost by the routed program; unexpected hits fail.

Legacy, unauthorized stale-tail, wrong pointer, wrong tag, NaN parent bound,
infinite center and NaN plane cases produce bit-exact fallback against legacy
in the SAME enabled pipeline. v4 retains the actual camera-point height/root.
Hashes may differ across profiles/backends; no bitwise cross-backend claim.

Two deliberately malformed exports verify missing-write sensitivity. With
`--omit-first-write`, canonical row0 stays NaN and fails at `output poison`.
With `--omit-optimized-first-write`, canonical completes twice, then optimized
row0 fails at that same gate. Both child processes exit101 as EXPECTED;
they are not successful graphics tests. These negative controls ran on Vulkan.

Raw final logs, fixture manifests and identity receipt are retained under
`docs/evidence/point-fine-domain-gpu-20261106/`. Earlier local16/17-case runs
preceded the trace-consumption assertion/near-support query and are NOT silently
substituted for these final gates.

## Reproduce

```powershell
node tools/export-point-fine-domain-gpu.mjs .air-agents/domain-full
node tools/export-point-fine-domain-gpu.mjs .air-agents/domain-fused --fused
$env:AIR_POINT_FINE_QA_FIXTURE=(Resolve-Path .air-agents/domain-full).Path
$env:AIR_GPU_BACKEND='vulkan' # independently repeat with dx12
cargo test --locked --offline --manifest-path native/Cargo.toml --lib native_point_fine_domain_gpu -- --ignored --nocapture
```

Select the fused directory for its independent run. For negative controls export
fresh directories with the omission flags and expect the named NaN failure.
No build-script generation, ordinary pipeline injection, new window, browser
workaround, security, counter, driver or power-setting change is involved.

## Limits And Next

Production routing remains OFF/unregistered. This test bypasses ordinary native
base-only transfer admission explicitly as QA; it does not add native detailed
terrain support. Radius is Earth, body/render origin is zero, and sources are
small controlled synthetic fields. Rebased near-camera precision, real streamed
fields, poles/seams, arbitrary grazing/extreme scales and temporal publication
still require independent gates. This is not a scene image or performance test.

The kernel does EXTRA observation/field evaluations. Its wall/pipeline creation
times are not GPU frame times or controlled cold-cache comparisons. Actual
pipeline creation took0.83..8.60s; shader compilation is NOT declared solved.
The original browser-capture numerical divergence remains independently open.

Next validate actual retained field/caller data and full-frame quality/cost,
then finish owned producer/CPU-RHI admission and atomic matching consumer-bank
publication before activation. No geometry, quality, step budget or feature was
removed to pass this gate. Full original product goal remains active.
