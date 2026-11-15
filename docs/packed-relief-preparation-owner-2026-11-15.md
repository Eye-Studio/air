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
