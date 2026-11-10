# Direct Shadow Query Host Integration

Follow-up: `direct-shadow-frame-2026-11-10.md` executes the complete owner.
Numerical comparison passes; sampled/analytic performance gates FAIL. Do not
activate this optional graph by default based on the source/host checks below.

## Scope

Optional integration of the shared query graph described in
`direct-shadow-queries-2026-11-10.md`. This is NOT an accepted fix for the
RTX 3060 Ti loading stall. Ordinary browser/native defaults remain unchanged.

## Implementation

- `shaders/webgpu/ray-direct-shadow-query-builder.js`: detached unique catalog
  and validated repeated execution descriptors; canonical shader math unchanged.
- `rhi/webgpu-pro-pipelines.js` and `rhi/webgpu.js`: explicit boolean
  `localShadowQueries`, default false, dry Direct only. Compile nine unique
  modules; pass ten or fifty repeated dispatch descriptors to the tiled owner.
- `index.html`: load the shared factory before renderer construction.
- `native/tools/assemble-shaders.mjs`: `AIR_LOCAL_SHADOW_QUERIES=1` requires an
  isolated `--out-dir`; ordinary generated output is explicitly rejected.
  Five dry profiles use the shared factory; wet profiles retain their graph.
- `native/src/gfx/pro_transport.rs`: validate manifest execution IDs before GPU
  allocation, compile unique stages, execute repeated indices inside each tile.
  Profiling capacity follows execution count, not unique module count.

Preserve tile-major dispatch, per-view immutable scene snapshots and dynamic
offsets. Scratch remains 240 bytes/pixel (15 MiB for a 256-square tile).
Missing, unknown, malformed or unused catalog entries fail closed. Never shorten
the fixed emitter schedule without changing its matching shader cursor contract.

## Verification

- `tests/direct-shadow-query-host.test.mjs`: four tests pass, real controller
  source with fake GPU; nine modules, ten/fifty descriptors, two-tile hundred
  dispatches and separate view snapshots. Default five-stage graph unchanged.
- `tests/native-shadow-query-export.test.mjs`: isolated export and rejection of
  malformed flags/default output pass.
- `cargo test --offline --manifest-path native/Cargo.toml --lib pro_transport::schedule_tests`:
  six tests pass; normal generated sources also validated by Naga during build.
- All 45 isolated optional dry-profile modules pass installed Naga. Receipt:
  `.air-agents/shadow-query-host-naga-20261110.json` (local research evidence).
- Final affected owner/export/historical-source fixtures: 20 pass, zero fail.
- `node native/tools/validate-pro-passes.mjs`: assembly/name checks pass only.

An earlier full suite had 6227 passes, 38 skips and three extracted-fixture
ReferenceErrors. Fixtures now supply the new closed-over capability constants;
the affected tests pass. Final full-suite rerun: 6268 tests, 6230 pass,
38 skip, zero fail, 287.842 seconds. Local log:
`.air-agents/shadow-query-host-suite-20261110.log`. Changed browser sources also
parse through esbuild with `write:false`; production dist was not overwritten.
No ordinary browser GPU image, native window, cold-start ratio or new full-frame
timing is claimed. Existing microprobe evidence is not reclassified as a full
host measurement. No production deployment of this optional graph.

## Next Gate

Execute the actual prepare/query/solar/compose owner graph and measure total
producer-inclusive cost before enabling it in the game. Fifty dispatches/tile
may offset compilation gains. Keep the published sunrise runtime separate.
