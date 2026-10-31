# Shared Solar Sky HDR Comparison

## Purpose And Scope

The earlier isolated scoped camera-body transform measured5.35..5.49% lower
whole-GPU time in fixed C/R/C (47.12/44.60/47.19ms), but only JPEG ROI equality.
That completed fixed gate must not be repeated unchanged. This successor ports
the SAME reviewed algorithm into shared source and adds current-renderer
same-frame private HDR replay. It is not a new empirical margin, standalone root
trial, smaller resolution or a production/default performance claim.

`shaders/webgpu/ray-relief-directional.js` adds
`applySolarSkyBodyDirectionalGraph(graph,functionRange)`. Six namespaced clones
redirect ONLY the camera-origin body query in getSkyColorInternal. Original
field/root/Sun/integral/surface functions and all other files are unchanged.
The all-rays-padded-v1 substitutions and composed helper pins match the archived
`a5e97691` source byte-for-byte. Tests genuinely vary `lineLighting` OFF/ON;
both selected Solar modules pass actual Naga. No backend-specific shader fork,
host dependency or manifest-default enablement.

## Host Contract

`rhi/webgpu-pro-pipelines.js::prepareSolarSkyComparison` explicitly compiles one
extra leaf through existing device/layout/cache/compiler admission, only in a
prepared full-source clear dry-world bank. Per-bank state is independent of
canonical pipeline selection; no automatic compile/retry or presentation toggle.
Failure, including falsey rejection, is retained and explicit retry works.
Disposal/retired-bank guards prohibit late pipeline publication. The normal
pipeline map is never changed. Native scheduling/default parity is not claimed.

`rhi/solar-sky-comparison.mjs` privately replays the entire Specular transport
twice into separate rgba16float outputs, with identical primary/direct/Glass
inputs. The candidate replaces just specularSolarLighting. One owned tiled
scratch buffer is reused serially; borrowed buffers/pipelines survive disposal.
`rhi/webgpu-aerial-comparison.js` now also accepts an exclusive custom pair owner,
retaining independent NaN poison, bounded row-aligned maps, error scopes,
metadata snapshots and submit/discard-before-cleanup semantics. Ordinary aerial
comparison retains its original path. A failed/omitted producer must not look
like two equal zero buffers.

Frame-target hooks encode the private pair immediately after the ordinary
Specular transport on the same real view. Ordinary presentation/history is not
redirected. Captured metadata includes frame serial, target generation, source,
view slot and a detached actual uniform-array snapshot (camera/Sun/AA/rebase).
Source copies occur only for an explicitly requested capture. Frame generation
cannot satisfy a comparison request: the host asks for a real frame.

`env/browser/solar-sky-comparison-qa.mjs` exposes manual Prepare/Capture buttons
only for exact loopback +`framePerf=1&solarSkyCompare=1`. No panel, shader compile
or comparison GPU allocation on an ordinary visit. Captures add diagnostic work;
exclude those frames from performance measurement. `tools/stage-solar-sky-comparison.mjs`
copies a clean checkpoint into one private local route and hash-unique bundles;
it verifies bytes and preserves ordinary root/game documents, build-info/assets.

## Verification State

Shared source and host implementation/checkpoint only at this stage. Earlier
fixed cost is historical evidence, not acceptance of this source/host runtime.
Current HDR, moving-view, live retirement, ordinary FPS and production promotion
remain OPEN. Do not report a deploy or speedup from these tests.

Independent existing Codex worker ported/reviewed exact shared source and
identified a falsey host-error bug, fixed by the coordinator. The coordinator
owns pair replay, private readback, host/UI/staging and acceptance. Paid Cursor
executor breaker remains; no paid retry or additional agents.
Full Node run2883tests:2857PASS/0fail/26skip83.740s. Three subsequent tests
(staging, live-dispatch seam, late-compile closure) pass in the focused24test run,
which includes actual Naga for both line-light profiles. Mock-resource tests are
not GPU execution; no current application HDR result yet.

Next gate: use the existing Chrome tab/local HTTPS, wait for full real renderer
readiness, explicitly prepare once, capture current same-frame stored HDR under
changed camera/FOV/Sun poses, inspect image/errors and retire to menu. A quality
failure stays rejected; do not weaken HDR thresholds. Only then consider current
whole-frame cost and a separately guarded/default rollout.
