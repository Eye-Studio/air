# Representative Optical Cost And Binding Reuse

## Findings

The previous96x64fixture was insufficient for cost admission. A new fresh
960x544execution uses the same full94800-triangle actor, three spheres, floor,
point light and all Direct/Specular/Glossy stages. No retained HDR is an input.
Twelve frames, first four excluded from medians,135spatial tiles.

The staged graph executes2160transport passes before guides/reconstruction.
The first per-pass diagnostic measured23.199744ms whole GPU and43.0061ms
INSTRUMENTED CPU encode. Stage timers/proxies affect that CPU number; it is not
the unwrapped comparison below. Primary visibility alone measured5.57056ms.
These are controlled graph timings, NOT browser presentation or game FPS.

### Pass Consolidation Rejected

The optional borrowed compute-pass API retains identical tile-major/stage-minor
dispatch order, all Z lanes and one record slot. The owner never ends a supplied
pass, including on errors. An optional graph `transportPass:'view'` can use it;
default stays `staged`. This is not the earlier rejected stage-frontier batch.

Actual staged/view/staged comparison kept all14final raw targets byte-exact.
Whole GPU30.474240/29.163520/22.151168ms:31.63%control drift. CPU encode
37.6614/34.2362/36.5015ms, only7.67%gain. Cost gate rejected. Do not promote
the view policy or repeat unchanged hoping for better timings.

### Bounded Binding Reuse

`rhi/webgpu-aperture-transport.mjs` now supports opt-in `bindingCache:true`:

- One IO bundle keyed by all seven target identities; one optical bundle keyed
  by sequence-buffer and demand-texture identities.
- Tile-buffer LRU bounded to `max(1,floor(256/maxTiles))` entries. Per-tile
  continuation keys include role/access/slot/offset/size. Record buffers/layouts
  are fixed within this owner. No unbounded cache by camera/frame/sample.
- Validation still runs on every hit. Dispose drops cached references; owned
  payload still retires through the original fence-aware resource owner.
- No WGSL, dispatch order, ray count, sampling, precision or view size changes.
  Driver descriptor memory is not included in nominal texture/buffer accounting;
  cache cardinality, not a fabricated exact descriptor-byte estimate, is bounded.

Clean off/on/off comparison, no concurrent validation job:

| Measurement | Before | Cached | Repeat |
| --- | ---: | ---: | ---: |
| CPU encode ms |38.1011|20.4462|38.2815|
| Whole GPU ms |25.165824|21.364736|22.020096|

CPU recording fell46.46%, control drift0.472%. GPU drift13.33%FAILS stability,
so neither GPU speedup nor whole-frame FPS is admitted. The earlier cache trial
overlapped a CPU test job and is not the performance receipt; do not select its
greener GPU result instead. Repeating after known load removal produced the
clean receipt above, not a reheating sweep.

All14large final targets are byte-exact. At the end, cached mode has one IO,
one optical,135tile entries and810record groups, with8910record hits; disposal
clears all cached entries and owned payload. A separate74fresh-frame moving
96x64requalification (cache ON) matches all105prior readbacks and74sample hashes
through real pose, sphere, camera and optics changes. The original transport
default and optional graph cache default remain Off pending whole-path gates.

## Real Quality Failure Exposed

At960x544and unchanged0.3m stress-test aperture, the conservative physical
support exceeds the existing384-pixel dilation capacity. The CPU planner
returns unconditional FULL with reason `dilation-capacity` even after static
guides exist. Every one of522240pixels stays reactive; final effective count1,
not11. The actual inspected image is noisy and NOT accepted. Diaphragm, clearance
bound and sample sequence were not changed to hide this failure.

Next fix must preserve the whole physical support while extending/replacing
the bounded dilation, or conservatively make the wide fallback conditional on
actual seeds/changes. Do NOT simply clamp radius, label static inputs trusted,
skip visibility rejection or reduce aperture to make a test pass.

Even after CPU binding reuse, measured GPU cost remains roughly21–25ms and CPU
encode20ms for this controlled scene. Full-frame100FPS is NOT achieved. Review
targeted hidden-visibility recovery +existing near/far reconstruction rather
than increasing whole-scene sample counts. Full current goal remains active.

## Evidence And Tools

- `tools/optical-live-budget-gpu.mjs`: authenticated retained GEOMETRY/textures,
  fresh transport, per-pass or whole-region timestamps, separate CPU encode/
  finish times and final raw image/metadata. Whole mode uses two identical empty
  marker passes; CPU graph encode is not proxy-instrumented.
- `tools/helpers/optical-pass-profiler.mjs`: query sets chunk at4096queries;
 2167passes require two sets. BigInt subtraction precedes numeric conversion;
  raw monotonic counters and byte offsets are validated. Mixed pipelines within
  one pass are not falsely attributed to its last shader.
- `tools/optical-live-budget-paired.mjs`: bounded off/on/off or staged/view/staged,
  three fresh graphs, whole markers and independent final byte comparison.
- `docs/evidence/optical-view-budget-20261108`:341authenticated artifacts,
  132deduplicated blobs,7,789,869stored bytes vs259,643,146raw bytes. Includes
  clean binding comparison, rejected view comparison and stage diagnosis.
- `docs/evidence/optical-bindings-motion-20261108`:172artifacts/49source pins,
  170unchanged artifacts reference prior siblings. Source evolution remains
  explicitly pinned to this successful actual GPU requalification.

New focused tests:8profiler,6borrowed-pass,6cache,2cost-evidence. Existing graph,
transport and old authenticated WGSL/raw receipts remain checked. No browser
tool is available in this session; no ordinary visual/console/FPS acceptance or
native GPU execution is claimed. Public revision remains89c527150.

Final fullNode4918pass/38skip/0fail, exit0. Production webbuild153.1s and offline
Cargo check pass, existing native warnings only. Pass assembly unchanged. These
checks do not close the identified optical quality or ordinary runtime gates.

Reference: WebGPU uses dispatch-level compute
[usage scopes](https://gpuweb.github.io/gpuweb/#synchronization); this permits
the tested pass API, but does not prove it is faster.
