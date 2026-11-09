# Reconstructed Indirect: Explicit Host Integration And Motion Sequence

## Runtime Integration

`env/browser/modules.mjs` exports the existing shared owner as
`EngineIndirectContinuation.createReconstructed`. The existing Pro/RHI
`prepareIndirectContinuation` API now accepts `reconstruction:true` alongside
body radius and bounded frame/tile counts. Default false keeps the old exact
route. Reconstruction and the experimental point-field policy cannot be mixed
silently; the API rejects that unqualified combination.

`rhi/webgpu-pro-pipelines.js` routes every kernel through the same serial
compiler admission, stage reporting, layout-aware pipeline cache and source-bank
checks as other renderer features. It overrides forged scene entries/geometry
with the actual current scene snapshot. Configuration and source-bank identity
remain pinned; unsupported world/ring/water/cloud banks reject preparation.

Compilation completion only marks the new technique **prepared**. The explicit
`publishIndirectContinuation` method enables it once at a real frame boundary.
`rhi/webgpu.js` calls that method before view upload/dispatch and resets temporal
blend, motion-blur history and exposure on publication. Menu/generated-only
frames cannot publish it. Existing target dispatch chooses exactly one indirect
route and never draws canonical lighting again over the reconstructed output.
Status exposes prepared/ready and technique independently.

This is an explicit optional API, not a new default, settings-screen feature or
automatic game activation. Pixel-centered primary inputs are still required;
coverage-jittered, lens-jittered and unqualified scene combinations must not be
silently admitted. Public game output has not changed from this integration.

## Actual Pro/GPU Sequence

`tools/reconstructed-indirect-host-motion-gpu.mjs` executes the real Pro factory
and central compiler/cache on D3D12, then the real target method's selected
indirect branch. The dispatch plan is deliberately limited to that branch;
the complete progressive core, actor, optics, post and presentation are **not**
executed. This is not ordinary browser, full-frame FPS or whole-game acceptance.

Unlike the prior retained-camera test, each of three views dispatches the actual
primary trace again into poisoned G-buffers. The views translate the camera,
change its look direction and advance sample serials1/2/3. Owned full camera
packets retain F64 origins and use freshly recomputed altitude. The CPU helper
keeps local camera/target differences separate from large F64 world anchors;
fractional local positions survive rounded 1e15m world metadata in unit tests.

Owned run66440/child33132 exited0 after33.846311s; report errors are empty.
Every view has40,960 sparse RGBA samples bit-identical to the same view's exact
reference; coverage-zero pixels receive exact full-resolution fills. Primary
hit images differ across all views, so frozen retained data cannot pass.
All output values are finite/nonnegative and alpha bits match the reference.
Before disposal no tickets are live; after disposal slots and child owners drain.

Permanent evidence: `docs/evidence/reconstructed-host-motion-20261109/` retains
the original report/pins and failed admission separately. Eighty-five unique
blobs use48 local gzip files (4,865,045 bytes) and37 authenticated sibling reuses.
`node --test tests/reconstructed-host-motion-evidence.test.mjs` independently
reconstructs raw sample/fill/far/alpha checks, different primary images, camera
packets, untrimmed timestamps and lifetime/compiler descriptors. Negative
controls include reauthenticated frozen-primary, trimmed-cold-time and altered
scope/canonical data. Executed pre-error-path-fix sources remain immutable.

| View | Primary ms | Exact GI ms | Reconstructed GI ms | Exact Fills |
| --- | ---: | ---: | ---: | ---: |
| baseline, first use | 6.619136 | 268.959744 | 74.645504 | 84 |
| lateral/look | .851968 | 40.632320 | 18.808832 | 147 |
| advance/yaw | .786432 | 38.862848 | 18.087936 | 83 |

These are single timings from a changing-camera sequence, not repeated warmed
medians or a stability-qualified benchmark. The first-use outlier is retained,
not trimmed or averaged away. Its exact driver/scheduling/first-use cause has
not been isolated; startup smoothness remains an open gate. Do not substitute
the later timings for first-frame behavior or claim100FPS.

The first attempt failed **device admission**, not WGSL: the isolated-test
request allowed six storage textures, while the existing Pro output layout
needs seven. This adapter supports eight. The corrected host test explicitly
checks and requests eight, as required for the full existing Pro layout; the
reconstruction kernel itself still uses six. This does not qualify hardware
whose limits do not meet the existing Pro contract. Failed diagnostics and
executed input/source generations are preserved separately.

## Post-Run Failure Gate

Independent inspection found a lifecycle gap: a child fence failure waits for
device loss before settling, but the outer owner previously remained ready
while another outer slot was free. `rhi/webgpu-reconstructed-indirect.mjs` now
requires both children's readiness in status and encode. A mock with two slots
and independently completing/failed fences proves immediate rejection without
allocation or encoder commands, and full cleanup after loss. This error-path
change happened after the GPU sequence; it is CPU-qualified, not an induced
GPU fault test or retroactive replacement of the executed source snapshot.

## Integration Checks

Final full Node run96084:5889 tests,5850 pass,39 skip,zero failures,127.022s.
Offline native check26854 passed in13.16s with existing warnings before the full
Node snapshot suite; no generator race. Default shader assembly also passed.

Final web build20035 completed137.0s from dirty `f4b131b82`:
`app.584653fbc0.js`, `character.15000e1ba1.js`, `styles.be87a848e6.css`.
An independent write-free esbuild of current module inputs reproduces the
character hash exactly, including the child-readiness fix. The earlier142.0s
build had the older module snapshot and is not the final receipt. These are
local dist artifacts, not an updated LAN/public deployment or browser screenshot.

## Next Gates

Connect explicit game demand/settings without changing defaults before actual
image/console checks, then test camera/actor motion, moving light, disocclusion,
resize, supported optics and complete frame cost. Temporal quality and first-use
hitches remain unresolved. Native/shared-source activation requires its own
host and runtime validation. No new production deployment is claimed; all other
requirements in `platform-parity-goal.md` remain active.
