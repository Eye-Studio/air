# Shared GPU Pose Consumer Integration

Candidate branch: `codex/fine-parent-domain-trace-20261104`, building on the
36787cd77 authored numerical core and 0d5ebe31 owner contract. Default OFF;
this is not a public release, planet-performance fix or native game admission.

## Implementation

- `rhi/character-skin-pose.mjs` owns immutable bind/UV snapshots, per-frame
  matrix/previous-position snapshots and a checked skeletal compute pipeline.
  A private device+encoder-branded publication exposes one XYZ/UV storage+vertex
  buffer, normal/previous vertex buffers and an atomic validity status.
- `engine/character/index.js::getSkinGpuInput` supplies current skeleton matrices
  and CPU previous-presented positions. Full CPU bake, foot contact, headlamp,
  bounds, history and refit arithmetic preflight remain intact.
- `rhi/character-pass.js` borrows current/normal/previous streams in all views,
  avoiding their CPU uploads. Compact indices expand to source indices so the
  same topology works with full GPU arrays and subsequent CPU fallback.
- `rhi/character-shadow-refit-pass.mjs` borrows the same XYZ+UV storage, skips
  its duplicate posed-buffer upload and applies body placement exactly once.
  It never owns or destroys the borrowed pose. CPU pack/preflight remains.
- `rhi/webgpu.js` creates these owners on demand, encodes skin before refit and
  raster, reduces both status buffers before display, invalidates publications
  after submit/abort, and drains consumers before releasing buffers. Failed
  optional encoding drops the unsubmitted frame and requests CPU retry/reset.
  A failed retirement fence retains ownership for explicit retry.
- `env/browser/app.js` admits only an exact loopback request with one
  `framePerf=1` and one `characterGpuSkinning=1`, with a character present.
  This forces the existing GPU-refit prerequisite for this entry only. No user
  default is changed. CPU fallback uses the existing motion-cut mechanism.
- `shaders/webgpu/character-skin.mjs` adds an optional checked variant. The
  unguarded source remains unchanged; the native assembler exports BOTH from
  this same source. No native gameplay consumer is claimed.

## Evidence

Two independent bounded Codex workers supplied owner lifecycle and borrowed
refit regressions. They ran only assigned tests and were closed. Cursor's
existing empty-timeout breaker remains in effect; no paid retry was made.

Actual existing Chrome tab 1570324723/browser4, existing HTTPS server, no new
tab/window/server. Initial private v1 ran mono and stereo with authored run
animation, showed both actor views, reported no console/GPU errors, and returned
to the menu. Original automatic-animation and stereo-OFF settings restored.
Images were inspected live, not saved as durable image fixtures.

Final private v2 uses app `07fd983b73`, character `7b504db65e`, styles
`be87a848e6`. Ordinary host entrypoint/manifest/data were not replaced. Exact
staging manifest hashes:

```text
app 07fd983b7372d239966332d4fb07af317d82235c3be492c2bcbf9c6c92ef7efa
character 7b504db65e33fb130420146d5075e846b5d9974d75dee5e8481b93cb943355d6
styles be87a848e690be80084831916cbf3ae0b314c8a68e87cf9f8fa7678ea27d6917
```

Reproduce final private build at
`/tests/character-skin-integration-20261104-v2/?qa=lab-front&framePerf=1&characterGpuSkinning=1&gpuPassPerf=1`.
Actual v2 visible diagnostics at 27 submitted actor frames: skin pass present,
CPU character upload 0.00ms median/p95, no errors. Skin 0.33ms and refit 3.80ms
are UNQUALIFIED snapshots: RAF median 1008.30ms. Not FPS or an A/B speedup.
Final v2 diagnostic refit OFF restored CPU uploads (64 samples, upload median
1.20ms); no skin stage remained. ON was restored for a GPU reentry check.
Reenabled GPU produced another 69 submitted actor frames, upload median/p95
0.00ms and 68 measured skin passes, errors0; final menu exit passed. This is
sequential functional observation, not paired performance evidence. No live
scene GPU owner was left running after the check.

Both checked/unchecked sources pass explicit Naga. Offline native check passed
in 7.81s with 52 existing warnings; not native GPU execution. Web build passed
in 103.2s. Focused owner/refit/raster tests pass 58/58; RHI retirement tests
cover retry after failure of refit, monitor, skin monitor, skin and admission.
Final full suite: 3073 total / 3031 pass / 42 skipped / zero failures,
52266.9194ms. Cargo shader generation ran only after the earlier Node suite
was terminal; final suite ran after Cargo/build completion. Initial seven
disposal-fixture failures were missing new owner bindings in the extracted
test contexts, corrected without disabling production guards.
Checked WGSL SHA-256:
`f147f2d4ae181298fa05435297ffe1316b85a99b251009a72c2b79fb5233bf53`.
`node native/tools/validate-pro-passes.mjs` assembled every active pass; this
last check is assembly only, not additional GPU compilation or FPS evidence.

## Remaining Gates

Actual invalid-output GPU status/admission injection; final-version multiview
history/reset/reentry image comparisons; paired foreground whole-frame CPU/GPU
cost; CPU full-bake removal with exact contact/headlamp/fallback authority;
native consumer/runtime parity; public/default promotion. Existing Earth
secondary-ray GPU bottleneck is not addressed by this actor transfer change.
Do not repeat the already passed standalone idle/run/jump kernel parity gate.
