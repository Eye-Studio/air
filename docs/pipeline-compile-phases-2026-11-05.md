# Browser Pipeline Compilation Boundaries

Previous continuation was PROGRESS: shared integer star hash committed5ac4ff837
with captured GPU controls and tests. This continuation returns to actual
NVIDIA startup/performance; no new shader algorithm/default is changed.

## Actual Current Observations

Existing Chrome3/tab1570325110, candidate app.17008e73f3.js, Orbit. The same
previously pending compilation completed without restarting the page. Console
reports specularSolarLighting211930ms then specularCompose96ms. Earlier
glassPrepare109151ms, Expand22545ms and localLighting70179ms were also real
ready messages, not timeouts assumed to be failures. No console errors observed.
The final image showed stars, planet limb and astronaut; camera view did not
establish torus collision/geometry correctness or universal visual acceptance.

One rolling120-sample snapshot showed total GPU~30.24ms and Glass~25.62ms,
Specular~1.57ms, CPU~12.25ms. This observation overlapped a build, changed daylight
and earlier background intervals; it is NOT a controlled benchmark, A/B gain,
Earth-scene measurement or achievement of the user's100FPS goal. It corroborates
the need to inspect full Glass work, not quote the interim gray frame's88FPS.
After recording readiness, used the ordinary Menu button and verified scene menu
to avoid leaving this owned QA scene rendering during subsequent build work.
Original native window and other browser tabs were not touched.

Read-only Ampere source attribution: glassStagePrepare includes initial second
wall/behind/reflection geometry queries, Fresnel/glint/hoop glow, but not sky or
atmosphere integration. Expand does not already own these initial queries.
No new accepted source optimization follows merely from those compile times.
Do not repeat the closed query-fission/header-cache/reordering experiments.

Current Chrome156.0.8078.73 GPU process22648 has dxcompiler.dll1.9.2609.0 and
D3DCompiler_47.dll10.0.28000.2270 loaded. Presence of either DLL does NOT prove
which compiler handled an individual pipeline. Official
[Chrome121 notes](https://developer.chrome.com/blog/new-in-webgpu-121#use_dxc_instead_of_fxc_for_shader_compilation_on_windows)
describe DXC as default on SM6+ Windows D3D12. There is no evidence supporting
an FXC diagnosis here; no flags, security settings, DLLs or drivers were changed.

## Implementation

`rhi/webgpu-pipeline-cache.js` now accepts an optional per-request
onCompilePhase observer, excluded from immutable pipeline identity. Only the
original cache-miss creator receives events; cache hits/pending coalescing do
not replay compilation notifications. Two explicit API walls:

- module-validation: createShaderModule plus awaited getCompilationInfo and
  rejection of WGSL errors.
- pipeline-creation: awaited createComputePipelineAsync.

These are API wall intervals, NOT a split between DXC and the driver. Queue wait,
source assembly, layout creation and GPU execution are outside these intervals.
Observer events are frozen, started/ready/error with elapsed milliseconds;
invalid/backward/failing clocks yield null, never a made-up duration. No clock
is sampled without an observer. Synchronous throws AND rejected asynchronous
observers cannot change rendering success or cause an unhandled rejection.
Real compilation failures still evict the entry and propagate; device/scene
retirement checks remain before admission and publication.

The pro owner reports these events as console messages:
`[WebGPU] compile-phase PASS {phase,state,wallMs}`. There is no per-frame timer,
new resource/binding, shader source, precision change or compiler setting.
Native is unchanged. The new API has14 focused tests, including exact25/1000ms
fake-clock boundaries, cache-hit identity, WGSL/pipeline failure, retirement,
observer exceptions/rejections and the no-observer/no-clock path. Independent
review found the async rejection gap; fixed with a negative regression test.

## Actual New Earth API Records

Reused the same menu tab for instrumented QA build app.2ea5ebd051.js. Clicked the
real Earth button; its progressive base frame appeared while requested features
compiled. Actual complete trace pair: module-validation224.900ms,
pipeline-creation3900.800ms. Actual complete directPrepare pair:
module-validation41.200ms, pipeline-creation17704.500ms. Later actual Solar:
module-validation38.300ms versus pipeline-creation75932.300ms. Twelve verbatim console
records are retained in docs/evidence/pipeline-compile-phases-20261105-earth.json.
This identifies pipeline creation, not module validation, as the larger API
wall in these observations. It does NOT separate backend lowering, DXC, driver,
cache I/O or scheduling inside that API call. Build was concurrent; no controlled
cold comparison, permanent timing estimate or FPS improvement is claimed.

The runtime build predates final async-observer error-isolation verification;
the real pro observer is synchronous console output. Final source validation and
full-build outcome are separate. Next inspect later heavy Earth pass phase
records on this SAME live tab; no new tabs/reload while its queue is active.
Target the measured pipeline boundary, not JS validation/layout tweaks or an
unsupported FXC/driver conclusion. No public deployment or FPS fix is claimed.

Final source build including the observer rejection fix passes161.1s,
app.8b2c346c2d.js; full suite3463 total/3408 passed/55 skipped/zero failures,
74045.4712ms. Focused cache14 and combined scene/cache40 tests pass. Final
read-only Ampere review found no remaining async-fix issue. This final bundle
was NOT loaded over the still-running instrumented Earth QA; runtime phase
evidence identifies app.2ea5ebd051.js explicitly.

Latest Earth HUD: atmosphere ready/reflections ready-idle-idle, fine Copernicus
GLO30 collider resident, WorldCover layers ready; no console errors observed.
Rolling GPU frame29.88ms, Specular17.07ms, Trace4.62ms, Direct3.83ms, aerial
produce1.51ms/resolve0.79ms. Samples may overlap preceding build work and are
not a matched benchmark or exact per-component sum. Earth performance remains
unacceptable; no all-features/full-quality or planetary-photo coverage claim.
