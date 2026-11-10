# Query Storage Initialization

## Shared Compiler Pass

`optimizeClearQueryStorageInitialization` follows the local-reset pass in
`shaders/webgpu/ray-direct-query-composer.js`. The browser/native entry point
`composeOptimizedClearDirectTransport` chains composition and both passes. No
new user flag, layout, sampling method or platform-specific shader copy.

Only two additional leaves change: `direct-prepare.wgsl` replaces whole-record
construction with eight exact named metadata assignments (no13slot query clear),
and `direct-sun-shadow-prepare.wgsl` removes its10slot clear. Local A-pass output
is retained. All15other modules match the prior demand source byte-for-byte.
464B logical records,18catalog IDs,19/59max schedules, depth/source-demand rules,
small-body biased query0 origin and all reducers remain unchanged.

The primary metadata preserves color, solar visibility, view root/readiness,
phase, active kind, error and expected count. Pending small-body view rays write
their origin explicitly; the phase0 consumer checks readiness before reading it.
Sky Sun prepare STILL clears13slots before partial camera/scatter preparation.
Ordinary directional Sun queries fully write every counted lane; unused lanes
are protected by count/state guards. Passes reject missing/mutated prerequisite
markers, stores, guards, resets or catalog/order and reject double application.

Metadata `queryStorageInitialization={version:1,primaryQueries:false,sunQueries:false}`
marks this transformation. The nominal416+320B reset removal per ordinary pixel
is SOURCE-LEVEL store arithmetic, NOT measured external-memory bandwidth.

## Three Actual GPU Jobs

- Full child29360/session70197: exit0/151.040s, original5stage canonical baseline
  versus optimized graph;56exactF16outputs/7modes with authenticated original
  primary packets and house/floor/sky witnesses. All actual dispatches/timestamps
  retained; candidate10/13slot data not globally zeroed before use.
- Sun child34308: exit0/2.444s,21exactF32cases/6invalid controls with old canonical
  source/inputs authenticated. Disabled Sun leaves ALL7280query words at poison
  bits0x7fc01234 while output stays exact/finite; body witness14channels.
- Sky child25184/session59166: exit0/10.256s,15cases including small-radius,
  night, grazing Sun and atmosphere boundaries; maxF16ULP0. Six incomplete/stale
  schedules each reject561pixels. Every nonstale capture poisons scratch; stale
  control deliberately preserves completed seed state.18actual modules pass Naga.

Local32case evidence is inherited from the immutable A archive, not rerun or
claimed as new GPU work. Five captured full-frame local kernels match A exactly;
its26positive/6negative near-source poison proof remains applicable. Historical
verification uses captured bytes, not a potentially newer working-tree loader.
Current-source tests independently compare today's factory to the executed bytes.

Archive `docs/evidence/direct-query-storage-20261110/qualification.zip`:
19,275,262B SHA256
`26984190bb67ca190bf07cf47f37c188aca213b2aa47994296b83466cd6da50b`.
`tools/pack-query-storage-evidence.mjs` verifies full+Sun+Sky receipts, reference
archives, actual raw arrays, all current sources, Naga receipts and inherited
local proof. Tests reject forged poison words or a reauthenticated removal of
the essential sky reset. Earlier committed archives/hashes are unchanged.

## Cost And Limits

Original -> candidate median milliseconds:

| Mode | Original | Candidate | Budget |
| --- | ---: | ---: | --- |
| Hard0 | 2.425 | 2.654 | Pass |
| Sampled2 | 3.342 | 3.703 | Pass |
| Analytic3 | 1.278 | 2.294 | Fail |
| Headlamp off | .688 | 1.147 | Fail |

Budget candidate <= original*1.10+.15ms. The overall gate STILL FAILS, so all3
query defaults remain OFF, no production deployment. These are Direct-only
controlled measurements, not whole-game FPS, isolated/cold-start claims or native
window acceptance. Chrome and GROUND tabs remain untouched per explicit refusal.

Sartre34new tests/25rejection mutations PASS, A+B58PASS; coordinator42focused
source/evidence tests PASS; native/host11PASS including72actual Naga modules.
Worker CLOSED. Assembly/name validation PASS. Root/native serial results recorded
after terminal completion below. Public/selected b522636f7 unchanged; no root
production build replaces its LAN dist. Native ordinary consumption still OPEN.

Root6478tests/6440PASS/38skipped/0fail in344.380s, session42327 terminal exit0
(`.air-agents/query-storage-full-tests-20261110.log`). Then serial offline
gl-native check PASS15.61s/58existing warnings, session99339 exit0
(`.air-agents/query-storage-native-check-20261110.log`). Default native generated
WGSL checked, not runtime consumption of opt-in storage passes. All owned jobs
terminal. No unchanged GPU repeat or production deployment issued.

Next audit provably empty query phases and dispatch barriers/coalescing rather
than adding more compiler-only splits. Candidate invariants: headlamp's first
body phase sees no pending-body state; each line's second body phase sees none;
analytic Sun has no body query; large-radius sky view is already marked ready.
These are source observations, NOT implemented scheduling changes or accepted
optimizations. Preserve producer/reducer/lighting and real scene intersections.
