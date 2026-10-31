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

## Actual2090 Runtime: Quality Rejection

Clean2090b8533d683f0449c06589263686288380262f build completed115.7s:
app7b20dda07e /characterafaa801e63 /stylesbe87a848e6. Exact bundles, private
document, stage receipt, raw HDR result JSON and screenshots are in
`docs/evidence/solar-sky-hdr-2026-11-01/`. Existing Chrome3/tab1570325110 ran
the private planet-shadows route on trusted localhost4173, with actor GLO30/
ETOPO field35/12|terrain/16/2880/1072, photos, ready atmosphere and Specular.
Warmup still took minutes; canonical specularSolarLighting took96261ms. This
is NOT startup improvement. Extra leaf prepared once; exact extra wall not saved.

Each private pair reads the SAME live primary/direct/Glass inputs in one real
view:788x559/440492pixels/1321476RGB components. Serial258/FOV70 PASS: every RGB
component exact. Serial443/FOV25 FAIL:3components at one pixel x346/y202,
maxabsolute.1295166015625 and maxrelative.4099690881. Worst green is canonical
.31591796875 versus candidate.1864013671875. Policy remains absolute.0001
+relative.01 with darkfloor.01; do NOT average away a41% local error.
Between captures uniforms7(current FOV),111(previous FOV),69/70(terrainTile.y/z)
changed. Do not call FOV the only changed input. This is not temporal equivalence.

DECISION: REJECT candidate for default/production. Earlier fixed JPEG/cost
results do not override this counterexample. No further cost or unchanged
acceptance run was started. HDR alone does NOT establish which body/root/
integral result is physically correct; root cause remains unassigned. Full raw
HDR planes and bound terrain/relief/scratch buffers were not retained. Summary
checks report/bundle hashes and witness arithmetic, not unretained pixel planes.
Presentation remained canonical. FOV restored70 through normal controls; scene
exited to menu, Solar panel removed, errors0, then same tab returned to public
menu. Precise retirement wall not measured. No extra server/window or deploy;
ordinary local/public documents, build-info, assets and defaults unchanged.

## Next Material Diagnostic

Do NOT rerun the same view or blindly tweak empirical margins. Capture ONE
SAME-frame failing pixel after SpecularLighting and before Solar/tile reuse:
both arms' complete384B SpecularCompactPixel. Record index is localY*tileWidth
+localX with actual tile/eye offset and no reserved zero. Leaf ro/rd offsets
208/224, hit.t240, prior local color368, weight380. Preserve raw source bits,
tile parameters, exact496B FrameUniforms, binding18 relief, binding16 terrain
capacity/content, source/generation and both Solar hashes. A next frame need
not repeat the ray. Classify production branch ordering first. For SKY replay
complete getSkyColor plus separate camera-body outputs; for surface do NOT
substitute a SKY kernel or claim buffer-only parity without needed geometry/
textures. AIRSLF01 lacks full resources; AIRATM includes terrain but is not an
arbitrary full-Solar snapshot. This bounded witness determines the next fix.
