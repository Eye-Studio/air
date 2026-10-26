# Bounded Fine Relief Transfer Ownership

## Scope

The requested feature is the whole planetary surface with real elevation and
imagery, selected by observation distance. This checkpoint is transfer ownership
for moving fine elevation residency, NOT an integrated dynamic planetary LOD.
No floating mesh, new shader or second terrain source was introduced.

## Implementation

`env/browser/fine-relief.mjs` exports `createFineReliefLoader`. One explicit
owner retains the SHA-verified manifest and at most eight verified source tiles
(2,918,784 payload bytes). Adjacent 2x2 windows reuse their common tiles. Cache
keys contain both source filename and pinned SHA; failed transfers are not
retained. A 30-second deadline and sequential bounded reads remain unchanged.
Concurrent calls are rejected rather than letting cancellation of one caller
control another caller's transfer. Disposal aborts the current read and clears
retained source bytes. Independent owners do not share mutable state.

`loadFineRelief` remains compatible with the original one-shot caller. The
ordinary game still uses that caller; the new owner is not yet connected to
camera-driven publication. This must not be described as working global LOD.

`env/browser/app.js` captures the initial relief snapshot before asynchronous
mesh construction. Future payload replacement cannot mix generations within
that initial mesh's sampler.

## Evidence

Run:

```
node --test tests/fine-relief-residency.test.mjs tests/fine-relief.test.mjs
```

Eight tests passed locally with permanent ETOPO assets present. New cases cover
two entering tiles for an adjacent window, one manifest read, repeated reads,
eight-tile capacity, polar coarse fallback, bad-SHA rejection and explicit
retry, concurrent-call rejection, cancellation on disposal and cleared memory.
These are real asset IO/CPU tests, NOT GPU/FPS or ordinary game acceptance.
Full current-worktree Node suite: 1612 passed, 15 skipped, 1627 total;
`npm run build` passed in 4.3 seconds. The current worktree also contains an
uncommitted solar-energy candidate, so these checks are not a clean release
tree qualification. No public deployment or runtime acceptance is claimed.

## Publication Constraint

An independent Codex explorer inspected browser payload, GPU and Jolt ownership
without edits or runtime launch; its report was reviewed and the agent closed.
`app.js` initial payload assignment is not a live source service.
`env/browser/terrain-stream.js` captures a relief object when constructing the
regional stream. Jolt holds baked meshes. Reassigning the global payload would
not update either of them. Its existing pre-physics `publish` transaction is
the correct safepoint, but currently only switches local mesh generations.

Next integration must stage a generation-tagged relief snapshot, GPU resources,
replacement regional source and actor-covering collision mesh, then publish
them together with rollback. Camera and player may occupy different cells;
do not discard the player's detail just because a free camera moved away.
Reject stale asynchronous candidates. Merely overwriting the live GPU buffer
cannot provide rollback. Fine poles, full-pack deployment, native consumer,
photo coverage and rendered performance remain open.
