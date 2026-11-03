# Actual Specular Caller Capture

## Scope

Research-only addition on ordinary-earth-profile-20261103. This is a read-only
single-frame classification, not a performance fix or a public renderer release.
The production reflection formula, source capability, geometry and sampling are
unchanged. Browser mono dry-world capture is explicit loopback-only opt-in.

## Implementation

- rhi/webgpu-glass-transport.js::encode accepts observeTile after all stages of
  each tile, before scratch reuse. Default scheduling retains one grouped pass.
  Diagnostic observation ends the pass, then resets binding caches on resume.
  Admission retirement remains in finally, including observer/encoding failures.
- rhi/webgpu-specular-workload.js derives the four actual WGSL structs from the
  active dry compact graph (384 bytes/record). A separate tiny kernel reads
  scratch and accumulates 24 counters without changing scene bindings or data.
  Inactive records return before reading potentially stale continuation leaves.
- rhi/webgpu-pro-pipelines.js exposes the source from the ready graph;
  frame-targets forwards the observer. webgpu.js owns lazy creation, a 96-byte
  counter buffer/readback, submit-before-map and retirement before GPU teardown.
- env/browser/app.js exposes manual capture only with ordinaryBurst and
  specularWorkload=1. Timed burst and capture cannot overlap. Menu exit removes
  controls and prevents late DOM publication. Arm/map deadlines are 10 seconds.
  Aborting pending mapping unmaps it; closure before the map microtask prevents
  a new mapping after retirement. Synthetic history/presentation are not changed.

Local reproduction after staging with tools/prepare-ordinary-source-qa.mjs:

```text
https://localhost:4173/tests/specular-workload-scene-20261103/?framePerf=1&gpuPassPerf=1&ordinaryBurst=1&gpuBurst=1&gpuBurstStart=manual&specularWorkload=1
```

Enter Earth, wait for ready core/reflections and no source transition, then use
Capture reflection workload while the timed burst is stopped. Capture pass cost
is diagnostic overhead, never a frame-time sample used to claim savings.

## Evidence

docs/evidence/specular-workload-2026-11-03 contains final GPU fixture and actual
ordinary captures. Code-only bundle app.09c744067e.js used an explicitly dirty
snapshot of revision 028ce0854; source-qa-provenance.json retains input hashes.
It borrowed only pinned character.ad414e9e11.js/styles.be87a848e6.css; no data cook.

Actual tiny GPU fixture: 65 pixels, 3 partial tiles (last width 3), all caller
categories covered, poisoned inactive leaves, 6240 input words unchanged,
invalid=0 and GPU errors empty. This proves kernel/ABI/owner behavior over
synthetic records, not scene cost or image quality.

Actual Earth initial close/occluded view, 788x559 / 12 tiles:
440492 pixels; 425599 marked Specular; 123954 applied / 301645 inactive.
All applied primary hits are sphere-classified with roughness >=0.5.
41342 secondary sky (33.35% of applied), 82612 geometry: 2022 gravity body,
80590 other geometry; no character/sphere secondary hits. All geometry shaded;
no emissive secondary hits or invalid records. Source single-point-v3,
requested=null/state=unrequested/no transition, clouds off, errors empty.
This is a close obstructed view, NOT representative whole-scene coverage.

Actual moved free-camera ground-only view: same complete coverage, all 440492
records inactive and zero applied/secondary counts; invalid=0/errors empty.
It is a useful inactive-path control, NOT an overview image or FPS success.
Several 240-frame runs were used to advance live camera controls; their mixed
navigation timings are NOT an A/B benchmark and must not be promoted as such.

Full Node suite with AIR_WGSL_VALIDATOR and the established NASA public-pack
probe skip: 2965 tests / 2937 pass / 28 skipped / zero failures, 37.033 seconds.
Log: ROOT outputs/specular-workload-final-tests-20261103.log. The old pre-fix
run retained 10 failures (8 extracted-scope/listener mock failures plus mapping
cancellation and duplicate-unmap assertions); all are resolved, not excluded.
Final focused source/owner/observer tests: 47/47 including actual Naga.
Shader assembly succeeds; this alone is not pipeline or performance acceptance.
Independent Codex worker wrote/reviewed observer and lifecycle tests; coordinator
integrated, inspected diffs and executed GPU/browser acceptance. No Cursor retry.

## Next And Limits

No optimization is accepted from these counts. In the measured close view,
geometry work is larger than secondary sky work; a sky-only replacement is not
justified as the sole cure. Obtain a useful unobstructed ordinary overview and
separate local geometry shading from planetary queries before choosing a new
algorithm. Do not repeat closed SSR/rough sampling/stagnation trials unchanged.

Capture is browser-only research, dry compact ABI only, one full real mono view.
Not native parity, public delivery, foreground FPS, transparency, VR, whole-world
coverage or a fix for the reported Earth regression. Full original goal remains
active. No new visible server, terminal window, tab or native process was opened.

## Useful Ordinary Overview Successor

Same source snapshot/bundle and existing tab/server, no source edits/build.
Reused EXISTING geographic view controller, not more navigation experiments:

```text
?scene=earth&framePerf=1&gpuPassPerf=1&ordinaryBurst=1&gpuBurst=1&gpuBurstStart=manual&specularWorkload=1&transmissionCameraQA=1&geoLat=22.99973&geoLon=0&geoHeight=370&geoPitch=-45
```

Actual image shows sphere cluster, house roof and surrounding ground without
spawn-close occlusion. No actor teleport, precision preset, forced source,
frozen physics, replacement Sun or renderer approximation. Free camera omits
character workload: NOT third-person/character/horizon/space acceptance.
Custom-coordinate button uses downward pitch; -45 comes from the URL view.
Fixed east/actor buttons target different longitudes; avoid.

Before grouped timing:32808active of440492pixels(7.448%);15895sky/16913geometry
(11611body/4285sphere/1017other). Roughness:9782glossy/23026rough/no mirror.
Later after burst:18954active,9214sky/9740geometry(7685body/1697sphere/358other).
All active primaries sphere-classed; invalid/emissive/unshaded zero. Source
single-point-v3/requested=null/unrequested/no waiting, clouds off.
Physics moves balls: NOT fixed-pose counts or exact per-timed-frame bounds.

Grouped240frames/final120 GPU samples: whole35.520512ms/p9537.9518976ms,
Specular25.034752ms/p9527.2662528ms, Trace.983040ms, Direct3.801088ms,
aerial Produce2.949120/Resolve1.507328ms. No truncated queries. Bounded loop is
not foreground FPS; no comparison arm/speedup exists.

Reloaded SAME app with ONLY gpuStagePerf=specular added. Same explicit camera,
normal ready source/reflections, live physics, existing240frame loop. Final120:

| Stage | Median ms | p95 ms |
| --- | ---: | ---: |
| Whole encoder | 33.030144 | 36.9065984 |
| Specular Prepare | .589824 | .786432 |
| Specular Expand | 11.567104 | 13.7003008 |
| Specular Local Lighting | .262144 | .458752 |
| Specular Solar Lighting | 9.502720 | 11.4065408 |
| Specular Compose | .393216 | .589824 |
| Primary Trace | .983040 | 1.310720 |
| Direct | 3.801088 | 4.194304 |
| Aerial Produce / Resolve | 3.080192 / 1.572864 | 3.735552 / 2.097152 |

Instrumentation changes pass boundaries; live balls/date differ.33.03 vs35.52
is NOT improvement. Separate medians are not additive. Pre-stage capture:
28034active,13349sky/14685geometry(11351body/2326sphere/1008other);
glossy13128/rough14906, invalid0. Raw reports, camera/source start/end, counts,
images and errors retained as overview-* in the same evidence directory.
No cold-start improvement, fixed equivalence, native or public delivery claim.

Independent read-only Codex shader audit f23347a8b found no demonstrated new
redundancy. Actual compact Expand already returns for inactive leaves; Solar
already guards emission/diffuse/zero visibility/unshaded/body main shadows.
Shadow/optical-depth origins differ. A nearer local hit cannot replace the
global root endpoint; old sky/parent methods remain closed. Source audit is
not GPU execution evidence.

NEXT target changes: primary-only raster/mesh acceleration cannot address
dominant measured work here. New planetary acceleration must serve nearest
reflected rays in Expand AND authentic Solar body queries, not just visible
primary triangles. Source-aligned mesh/worker prototypes are not that integration.
Local BVH only replaced already-fast explicit DDA and failed cost; no unchanged
retry. A new representation needs whole-prefix coverage/first-hit ownership,
local precision, source/LOD generation, fallback and shared browser/native
contracts, then actual HDR/whole-cost gates.
