# Primary Sky Query Host Integration

## Scope And Selection

Shared factory and retained numeric GPU evidence:
`direct-sky-queries-2026-11-10.md`. This milestone wires the factory into host
selection, not ordinary game activation or a NVIDIA startup fix.

`rhi/webgpu.js` and `rhi/webgpu-pro-pipelines.js` accept `primarySkyQueries`,
default false. Require dry world geometry, scalar Pro primary sky, and no
local-shadow query experiment. `index.html` loads the pure factory without
starting GPU work in the menu. The game does not request this option yet.

Each clear bank selects the nine-stage 464B graph. Cloud banks retain the
canonical five-stage 16B graph; cloud preparation uses family admission, not
the clear bank's extra leaf IDs. A completed preparation publishes atomically.
The identical view/Sun body module shares pipeline-cache compilation; the
Sun invocation still dispatches thirteen Z slices.

## Resource Invariants

The controller exposes a stable plan key made from stride, tile ABI and ordered
stage descriptors, not the source-bank object's identity. Equal plans across
relief-source updates reuse allocations. `rhi/webgpu-frame-targets.js` retains
at most two Direct owners per extent, one per plan; publication does not destroy
an owner referenced by an older unsubmitted encoder. Existing resize/dispose
boundaries retire both. Begin/dispose deduplicate aliased owners. Legacy test
controllers without a key preserve their one-owner behavior. A third plan fails
closed rather than evicting potentially referenced GPU resources.

## Native Export

`native/tools/assemble-shaders.mjs`: `AIR_PRIMARY_SKY_QUERIES=1` requires an
explicit isolated `--out-dir`, rejects the ordinary generated directory, and
cannot combine with `AIR_LOCAL_SHADOW_QUERIES=1`. Flags are strict 0/1 values.
Undefined cloud transport means ENABLED in the shared source. Consequently,
stock profiles remain unchanged and isolated export adds four explicitly named
`-clear-sky` variants, rather than silently turning off clouds in stock profiles.
Only eligible dry scalar Direct contracts transform. Water, lab and other
transport families remain canonical. Actual exported manifests carry nine
stages, 464B records and Sun-body Z13. Native runtime selection remains open.

## Checks And Limits

`node --test --test-concurrency=4 tests/direct-sky-query-host.test.mjs
tests/direct-transport-bank-targets.test.mjs tests/direct-shadow-query-host.test.mjs`
passes 15 tests using real source factories and fake GPU host calls, not GPU
execution. Tests cover clear/cloud preparation/publication, relief commit/
rollback, failed cloud compilation without publication, incompatible options, two-eye/encoder bindings, allocation reuse,
resize, legacy owners and bounded cache failure.

`tests/native-sky-query-export.test.mjs` exports actual files into a temporary
directory, compares unchanged stock/default bytes and validates all 36 new
Direct modules with Naga when the validator is available. This run executed the
Naga check successfully; no native window or new GPU timing is implied.

Historical evidence remains pinned: `tests/fixtures/sky-query-host-revision.json`
records exact reviewed hunks and complete before/after SHA-256 values for four
host/export files. Its helper rejects unknown revisions; no old proof hashes
were replaced. `tools/capture-sky-host-revision.mjs` recreates the fixture only
from the specified reviewed base revision. Historical replay is not GPU
requalification. Focused historical/export suite: 17 pass, zero fail.

Final full root run: 6316tests,6278pass,38skip,zero fail,265.98s;
`.air-agents/sky-host-final-tests-20261110.log`, session35827 terminal exit0.
The earlier run's six source-extraction/historical-test failures were repaired
without changing historical proof hashes; focused regressions and final full
run pass. Assembly/name check also passes (not driver compilation).
No browser build, selected HTTPS artifact replacement, production
deployment, ordinary image acceptance, FPS or cold application-start claim.
Measured remaining local and solar compiler closures are still open; solve
those and complete controlled ordinary-frame acceptance before activation.

Offline native gl-native check passed in16.02s with58existing warnings. The
user declined closing Chrome for profiling: keep it open, and do not turn
contended GPU timings into a performance acceptance claim.

The default npm test command now bounds test-worker concurrency to four.
An initial unbounded coordinator invocation was stopped by its verified owned
PID/tree and rerun with the limit; no Chrome or server process was stopped.
