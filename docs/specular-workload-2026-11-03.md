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
