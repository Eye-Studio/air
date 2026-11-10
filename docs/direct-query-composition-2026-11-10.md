# Shared Sky And Surface Query Graph

Previous turn made progress:56338f11e pushed the solar extinction split and its
full Direct proof. This step composes it with the qualified sky graph, rather
than adding another disconnected lighting approximation. Full goal stays open.

## Implementation

`shaders/webgpu/ray-direct-query-composer.js` calls the existing sky and solar
factories on the same canonical dry/clear compact Direct source. It reuses the
464B sky record and query slot zero for ordinary surface extinction AFTER sky
resolution. No appended solar record or extra query buffer. Query fields retain
origin48/root60/state76 offsets; per-pixel metadata remains the sky ABI.

There are eleven stage IDs, nine distinct modules. Sky view, sky Sun and surface
Sun stages use byte-identical WGSL and the same pipeline layout/cache entry.
Their dispatch Z counts are1,13,1. Within these three query stages one canonical
intersectGravityBody function is compiled, not three copies of body/terrain
math. Local lighting and directional visibility still compile their separate
closures; this is not yet one body module for the entire renderer. The original solar color,
four optical-depth density samples, Beer law and night/city tail remain exact.

Surface gather checks sky/ring FIRST, before any reused-field write. Ordinary
receivers reset slot zero and metadata, then original solar prefix gates may
mark the slot pending. The shared body changes query state1->2ready (4invalid).
Surface resolve requires prepared+ready, consumes once, sets query state3 and
phase2. Existing sky records stay untouched throughout these surface stages.
Invalid/missing phases expose error or unconsumed phase; compose stays the
canonical writer, not a universal scheduler-completion monitor.

`rhi/webgpu.js`/`rhi/webgpu-pro-pipelines.js` add strict boolean
`primarySolarQueries`, default false, requiring `primarySkyQueries:true`.
Explicitly requesting both selects the composer for clear banks. Cloud banks
remain canonical16B/five stages with atomic publication; prepared sky/surface
leaf IDs cannot leak into cloud admission. Existing plan-keyed targets retain
two owners and unchanged lifetime semantics. `index.html` loads both pure
factories/composer; no GPU allocation in the menu. Ordinary game does not pass
these opt-ins. Native exporter/runtime composition is not wired in this step.

The exact reviewed host-reversal fixture now includes these additive seams;
its original before hashes and historical GPU receipts are unchanged. Capture
uses fixed76841e21f as the pre-sky-host base, not moving HEAD. This is historical
source authentication, not requalification of an old frame.

## GPU Result And Failed Controls

Official Dawn0.6.2/D3D12 RTX3060Ti, Chrome kept open per user instruction. One
owned child at a time,300s deadline. Three trials executed identical WGSL:

- A child29520 exit1/79.899s:16positive frames exact; missing-sky control used
  a >100 invalid threshold on the last tile, which actually has only7sky pixels.
- B child11824 exit1/79.337s: first-tile crop still used >100; that crop has only
  ONE sky pixel. This was another invalid coverage assumption, not a shader fix.
- C child34856 exit0/94.660s: control derives the exact expected sky count from
  uploaded primary hit bytes; all1/1 inspected sky misses reject missing resolve.
  All16full320x192positive outputs match authenticated canonical bytes exactly.
  Other omitted air prepare/body/solar-color controls expose12281/3382/3382
  unfinished last-tile records. GPU validation and uncaptured errors zero.

The fixture contains only8sky misses overall: surface/house coverage is strong,
but this is not a broad sky-boundary matrix. The separate qualified sky controls
remain relevant; do not relabel this tiny sky sample as general scene coverage.
All three body IDs share one actual pipeline; the other two compile receipts
are cache hits. C body compilation7.286s, local41.543s, solar visibility28.793s;
prepare24ms/sky resolve123ms/surface prepare27ms/surface color54ms. These are
observations, not a controlled cold-cache speed ratio or ordinary startup/FPS.
Local and visibility compiler roots remain the priority. Chrome contention
disqualifies interpreting retained timestamps as an isolated performance gate.

## Reproduction And Integrity

`node tools/direct-solar-query-bounded.mjs <dawn-index> <fresh-out> combined`
validates all11modules with Naga BEFORE driver compilation. It owns one direct
child, requires a fresh folder, and kills no unrelated process. Tool
`direct-shadow-frame-gpu.mjs` uses actual primary buffers and complete tiled
owner; negative sky crop is explicitly recorded separately from the full frame.

`tools/pack-direct-solar-evidence.mjs` accepts the successful folder, destination
and optional rejected folders. It verifies exact primary/output packets,
completion fields, sky coverage count and all body-cache receipts. Archive:
`docs/evidence/direct-combined-query-20261110/qualification.zip`,14288485B,
SHA2569d50a2bfd41b097e96d584e38153f9280feb72a536b5a909b67a33ad80582cf5.
Both rejected owner/log/source/record receipts are retained inside the archive;
they were not rewritten as success. Current composed WGSL matches every executed
module. A reauthenticated fake sky-completion control still rejects.

Independent Zeno tests/review:8tests pass, all11Naga modules executed; no worker
GPU or performance claim. Final focused host/composer/evidence/reversal23pass.
Final full suite6337tests/6299pass/38skip/zero fail266.43s, session94773 terminal
exit0; `.air-agents/direct-combined-host-final-tests-20261110.log`. Assembly/name
validation passes too (not driver compilation). CPU-only catalog
extraction after the GPU trial preserves exact emitted WGSL. No selected dist
overwrite, browser build, production deploy or ordinary native/game acceptance.
Offline gl-native check passes15.67s/58existing warnings, session86845 terminal;
it validates active default native exports, not the unselected composed graph.

Next: remaining local/solar visibility dependencies and a complete controlled
frame/memory budget before ordinary activation. Preserve full goal's water,
geography, actors, optics, native/mobile/XR and release gates; this does not
complete any of those broad requirements.
