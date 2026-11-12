# Terrain-first Sun: full-frame cost rejected

The isolated candidate from `terrain-first-sun-protocol-2026-11-12.md` completed
on RTX3060Ti/D3D12: child10364/owner26816 exit0,457.136s, no deadline or GPU
errors. Exactly one atmosphereMain pipeline executed both roles,1626canonical/
1884candidate sets. All144phase-matched display captures and144HDR captures
are exact. Original12states/schema3/ABBAAB/image/cost gates were retained.

Cost acceptance is FALSE; required horizon gain is FALSE:
- Sun0/horizon median96.534528->95.617024ms (ratio0.990496), far below required10% gain.
- view-ground median6.684672->8.257536ms, P957.274496->11.010048ms: FAIL.
- sun10/ground warm maximum ratio1.077670: FAIL.
- sun-5/ground inclusive P95ratio1.06: FAIL.
- sun-5/horizon measured P95ratio1.093168: FAIL.

Do not activate/deploy/retry unchanged. Source-level Boolean equivalence and
correct images do not make this a useful performance optimization. It cannot
accelerate local misses. No ordinary browserFPS/native/mobile claim follows.

Raw17,026,548-byte archive/335files:
`docs/evidence/terrain-first-sun-full-rhi-20261112`, SHA256
`8297f247ae6a88e444ff3b13cf7513f0a801b5c3a697ebf0684c8637fffc7af5`.
`tools/pack-terrain-first-sun.mjs` retains exactly the independently consumed
artifacts plus source context, re-verifies from retained blobs, and includes
two renderer source files authenticated against captured source-provenance.
Default old-source reader rejects this candidate kind; dedicated admission
rebuilds the transformation and preserves all failed gates.

## Separate Startup Finding

Stage starts imply about113.863s between Post tile-neighbor start and Blit
start. This is NOT isolated neighbor compiler time: onStage timestamps before
progress-file I/O, then invokes/awaits the API; scheduling and other work are
included. Both selected and research factories emit identical7483-byte tile
WGSL SHA256c40107243402ec49d2e2657619a5846b7131fecce3a93b4c1b4156082dd1b0f0.
Earlier synthetic preparation~20ms does not isolate explicit layouts, cache,
device options or concurrent work. No causal GPU-load attribution follows.

Independent code review identified eager `ensureReflectionPasses()` launched
immediately before awaited Post construction; compiler admission does not own
Post, so overlap is possible. No explicit fence/timer sits between neighbor
and Blit. Separate follow-up now moves that eager call after ALL mandatory
constructor awaits, immediately before returning the renderer. Failure routing,
promise ownership, later frame demand and shader contents stay unchanged.
22source/lifecycle/disposal tests pass. This is actual shared browser RHI code,
not the rejected any-hit shader. It has NOT yet been GPU/startup qualified or
deployed; no114s or first-frame reduction is claimed. Next measure invocation/
completion/overlap using the existing optional compilation timeline, not only
stage-start logs, and qualify an isolated selected-release change.
