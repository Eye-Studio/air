# Generation-owned terrain preparation

Status: explicit opt-in infrastructure, not registered with an ordinary scene.
No FPS, GPU upload, native host or physics publication acceptance is claimed.

## Contract and implementation

- `engine/world/packed-relief-preparation.mjs` runs the existing packed surface
  reference and bounded adaptive builder with a positive generation number.
  Only the eight existing numeric preparation policy keys are accepted.
- `engine/world/packed-relief-preparation-owner.mjs` owns one running request
  and one latest pending snapshot. Replacing pending work settles its promise
  as superseded, rather than building an unbounded queue.
- Each request snapshots its limited frame, geographic interval, policy and
  unshared Float32 packet (maximum64MiB). Only the copy is transferred. Caller
  data is never detached or used after a yielding operation.
- Results publish only for the latest generation and only when the adaptive
  finite-sample gate succeeds with all runtime/certification flags still false.
  `takeReady()` consumes a CPU preparation result once; it grants no GPU or
  physics replacement authority. A new request or invalidation clears it.
- Invalidation cannot interrupt an already executing synchronous builder, but
  prevents that generation from publishing. Its bounded work finishes or hits
  the owner's deadline (default10s, maximum60s). A timeout terminates that
  owned worker and settles the ticket. No automatic retry of failed work.
- Disposal removes handlers, terminates the worker and settles active/pending
  tickets. A failed worker may be replaced only for separately pending work.
- `env/browser/packed-relief-preparation.mjs` supplies an explicit module-Worker
  factory; its worker entry imports the same shared CPU algorithm. No renderer
  or scene starts this worker implicitly.

The queue bounds packet snapshots to one active and one pending request, not
total process memory: source reference copies, refinement caches and returned
geometry also consume memory. Transfer reduces copying, not algorithm cost.
This is asynchronous execution, not incremental interruption or disk caching.

## Verified scope

Seven owner tests cover snapshot isolation, latest-only coalescing, stale
completion, invalidation, disposal, protocol failure, timeout/no retry, rejected
preparation, worker errors and packet/policy admission. A real Node worker-thread
executes the shared module, transfers typed geometry, then processes the retained
real packed-v4 fixture:16974triangles,246359samples, zero failed holdouts.
The browser Worker entry itself has not been run in Chrome; browser module-URL
packaging, GPU preparation, atomic renderer/physics swap and full-frame cost are
still open. Node thread execution does not prove browser responsiveness or FPS.

```text
node --test tests/packed-relief-preparation-owner.test.mjs
```

Keep canonical terrain active until a separately qualified GPU generation is
ready, with coverage checked for the actual view/query. Never use a stale local
tile miss to clear a long planetary visibility segment.

Independent Codex validator read-only review completed without concrete findings
in the scoped lifecycle/protocol files and reran7/7owner tests.23focused owner,
adaptive, surface and public-manual tests pass. Reviewer closed after reporting;
no browser or GPU qualification was performed by that review.

## Browser module execution follow-up

The actual browser module entry now executed over trusted local HTTPS in the
Codex in-app Chromium157 browser, not the user's installed Chrome tab. Explicit
QA page `tests/packed-relief-worker-browser.html` starts no scene or GPU. Prepare
its authenticated retained source with:

```text
node tools/packed-relief-worker-fixture.mjs .air-agents/packed-relief-worker-browser-20261115
```

Click its run button: the page hashes the12,886,552byte packet, starts the actual
browser host/worker, and validates returned typed geometry/generation/flags.
Observed result:16974triangles,246359sample calls,50922holdouts/zero failures;
caller packet still owned. Preparation elapsed844.1ms;52main-thread timer
callbacks occurred, maximum interval17ms in this run. These are one-run host
observations, not a frame-time budget, performance guarantee or browser FPS.
`docs/evidence/packed-relief-worker-browser-20261115.json` explicitly records
its provenance as a transcription of the observed accessibility output, not a
raw GPU capture. A source/receipt check and in-memory esbuild worker-graph test
do not replace that runtime observation. Scene integration, full-frame cost,
native host and GPU/physics generation publication remain open. Existing Chrome
QA tab remained in its menu; other user tabs were not changed.
