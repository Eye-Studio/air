# Shared Source Grid: Actual GPU Consumer

## Outcome

The 16 KiB shared source-bound table has an executed WebGPU consumer on NVIDIA
GeForce RTX 3060 Ti, Dawn 0.6.2/D3D12. It returns source-height and field intervals
by direct cell lookup, with explicit membership and fallback guards. This is
**not world ray-domain traversal, skipped steps, root/image identity or FPS
acceptance**. Queries supply observed coordinates and radial altitude; the shader
does not derive them from world rays. No ordinary renderer shader/default or
production deployment changed.

Final owned child 22980 terminated with exit 0 in 1.8915987 seconds. GPU errors,
runner cleanup errors and wrapper cleanup errors are empty. The wrapper keeps
the existing 6 GiB Job / 120 s wall / 256 MiB polled-output limits. Device clocks,
counter policy, security, TDR and other applications were not changed. The
adapter's own recorded identity is `nvidia-geforce-rtx-3060-ti`, nonfallback.

| Actual result | Count |
| --- | ---: |
| Input records | 10682 |
| Accepted actual source records | 10274 |
| Accepted finite boundary controls | 6 |
| Explicit fallbacks | 402 |
| Changed-table accepted field records | 10280 |
| Invalid-height-table fallbacks | 10682 |
| Outside-coordinate fallbacks | 10682 |
| Repeat normal outputs | bit-identical |
| Omitted output, including tails | unchanged poison |

The actual records come from the two pinned 5334-record normal/changed 80-byte
GPU captures used by the preceding CPU source-space experiment. Exactly 5137
records per group are inside the prepared unit-weight core. The additional 14
controls cover closed faces, split coordinates, outside points, NaN, infinity
and excessive inputs. These are conditional source-space checks, not a new
world-mapping/radial validation. Source-height and field containment is checked
for every accepted actual record, not inferred from aggregate counts.

`createComputePipelineAsync` took 19.6969 ms of host wall time in the final run.
This is not a GPU timestamp or a controlled cold-build/cache measurement, and
does not demonstrate improved game compilation time or frame rate.

## Implementation And Contracts

- `tools/relief-core-grid-stage.mjs` generates a standalone WGSL stage with
  three storage bindings: cells read-only, queries read-only, outputs writable.
  Cell/query/output strides are 32/16/32 bytes. The 32x16 shape and source-domain
  limits are baked together. Exact table length and invocation/output bounds
  guard reads and preserve extra output records.
- Index arithmetic is only a hint. A fetched cell must actually contain the
  supplied coordinate, including closed faces. Nonfinite/excessive values,
  malformed bounds, inverted heights, reserved-lane drift and unsupported tiny
  arithmetic fall back. Subtraction bounds take one outward bit step and do
  not rely on preserving subnormal results. No arbitrary reassociation proof
  or portable certificate is asserted.
- `tools/relief-core-grid-dawn.mjs` loads the actual admitted capture resources,
  checks the existing fixture identity, reconstructs the owned source generation
  and verifies the exact exported table SHA. The generation is
  `70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d`.
  This is coherent immutable **fixture** publication, not a persistent live
  renderer cache/invalidation owner.
- `tools/relief-core-grid-cases.mjs` checks actual uploaded height lanes, cell
  membership, finite-parent input and source samples. Field bounds must contain
  the real subtraction endpoints AND stay within the primitive F32 envelope
  plus one outward step. Arbitrarily wide intervals cannot pass.
- Height-only mutation adds 128 to each height bound. Both field lanes must
  change for every accepted record, while each record retains its status and
  cell ID. Aggregate acceptance alone is insufficient. The retained replay
  independently checks this stronger per-record condition on the actual data.
- Cleanup attempts error-scope collection, queue completion, every buffer
  destruction, device teardown and listener removal independently. Errors remain
  explicit nonacceptance evidence. A failed destroy does not await an unresolved
  lost promise. Mocked regressions exercise throwing scope/queue/buffer/device
  paths without starting a GPU process.

Independent Codex review found and prompted fixes for overly broad field
acceptance, aggregate-only mutation sensitivity and coupled cleanup. The GPU
shader itself was unchanged by the final per-record validator tightening; saved
normal/changed outputs were rechecked independently rather than launching a
third identical GPU workload. Cursor's paid-executor breaker remains closed.

## Remaining Gates

The next implementation needs rounded containment of an entire world-ray domain,
an amortized skip consumer with canonical fallback and proper source-content /
coordinate-frame ownership. Do not substitute observed radial values or CPU
per-ray interval tables into the game. Keep the exact field, geometry, iteration
budget and terrain detail. Before activation require actual changed/omitted
controls, exact first-root/image validation, then whole-component A/B/A cost.
This milestone does not execute Vulkan/Metal/native/browser full-scene gates.

## Reproduction And Evidence

```powershell
./native/tools/profile-dawn-sky.ps1 -Standalone -ReliefCoreGrid `
  -Capture .air-agents/sky-fusion-217-20261106.airspc `
  -OriginalCapture C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc `
  -RayDump .air-agents/solar-input-records-20261106/7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596-vulkan-repeat-00-solar-input-tile-0005.airrays `
  -DawnModule .air-agents/dawn-node-062/node_modules/webgpu/index.js `
  -RootQueries .air-agents/body-query-runtime-artifacts-20261106/queries.bin `
  -OutputDirectory FRESH_OUTPUT
```

`RootQueries` retains the existing wrapper/fixture protocol and is byte-pinned;
this stage does not trace those root queries. It consumes the recorded source
coordinates described above. `ReliefCoreGrid` is exclusive with other relief
modes, profiler/backend-label modes and observer-option chains.

`docs/evidence/relief-core-grid-gpu-20261107/` retains twelve compressed binary /
stage artifacts, actual `report.json` and `guard.json`. The LF-normalized report SHA-256 is
`31cd1eb65b4b3426226cf98c781e32770c6acee0dc801191bf03cc68f1972a65`.
The report pins each decompressed artifact. The retained-readback test verifies
all artifacts, reproduces exact inputs from prior GPU captures, regenerates the
executed WGSL, rechecks field widths/source samples and all negative controls.

Publication of earlier pending commits through `f8bdbc5a0` succeeded with the
per-command `git -c http.version=HTTP/1.1 push`. No global Git configuration,
credentials or remote URL changed. This observation does not prove HTTP/2 caused
the earlier GitHub server errors. These diagnostic-only branch pushes are not
production game deployments.

63 focused/related tests pass, zero skipped, serialized with test concurrency
one. Actual output is retained in the evidence directory as `tests.log.gz`.
The existing Pro-pass assembly check succeeds; only this new standalone GPU
stage was compiled/executed here. No full-suite or ordinary native/browser/Metal
acceptance is claimed, and historical unrelated audit-pin failures remain open.
