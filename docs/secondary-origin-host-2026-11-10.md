# Shared Secondary-Origin Host Integration

## Source And Host Ownership

`shaders/webgpu/secondary-transport-origins.mjs` now provides one explicit
graph transformation for both hosts. It applies origin-aware sky first, then
finite-air ownership, and prunes only changed modules with the shared selector.
Unchanged file bytes, entry points, stage order, dispatch and record layouts
remain intact. It rejects already-corrected sources and late optical adaptation.
The resulting manifest records `secondaryOriginPolicy: secondary-origins-v1`.

Browser registration lives in `env/browser/modules.mjs`. The low-level WebGPU
RHI accepts strict `secondaryTransportOrigins: boolean`, default **false**.
`rhi/webgpu-pro-pipelines.js` transforms each newly assembled bank after optional
query composition and before pipeline compilation. Atomic trace/output passes
are not rewritten. The option is fixed for that owner; capability/cloud banks
retain separate corrected graphs without mixing sources or resource contracts.

`native/tools/assemble-shaders.mjs` imports the SAME transformation. Strict
`AIR_SECONDARY_TRANSPORT_ORIGINS=1` requires an explicit isolated `--out-dir` and
rejects the normal generated directory, including an explicitly supplied alias
of that path. Every staged/default-profile graph uses the shared path. No Rust
shader copy, new binding or native rendering mode is introduced. Flag 0/unset
keeps ordinary generated WGSL unchanged.

## Evidence

`tests/secondary-transport-origins.test.mjs` checks actual Direct/Glass/Specular/
Glossy dry and wet sources, immutable graph inputs, exact pruning, registration,
double-application rejection and existing Naga validation for 42 modules.

`tests/secondary-origin-host.test.mjs` executes the browser pipeline owner with
controlled compiler dependencies: default-off leaves every source alone;
enabled applies once per transport for initial and prepared relief banks, never
to atomic passes. Native tests run actual default and enabled assemblers into
temporary directories and compare every main staged source to the shared
transform. Record sizes/stage descriptors agree; atomic `ray.wgsl` is identical.
Invalid environment values/default output are rejected before generation.
The first focused run passed 16 tests (before historical reversal tests below).

Two historical authentication tests in the subsequent full run encountered
the new host text before its reviewed reversal existed. Exact LF-normalized
before/after hashes and inverse edits now live in
`tests/helpers/secondary-origin-host-revision.mjs`, routed before the older sky
query reversal. This preserves old archive pins, NOT re-execution of old GPU
captures. Drift is rejected. Both formerly failing tests plus the new reversal
test pass in a focused three-test run. Initial full run: 6681 tests, 6641 passed,
two historical-host failures and 38 skipped. After the exact reversals, a fresh
full run completed: 6683 tests, 6645 passed, 38 skipped, zero failures, 286.124 s.
Both logs are retained under `.air-agents/secondary-origins-host-full-tests*`.
An isolated esbuild of `env/browser/modules.mjs` also succeeds (2.4 MiB output);
the served `dist` was not rebuilt or replaced.

## Limits And Next Gate

This closes shared assembly/host admission, not ordinary activation or visual
acceptance. The browser option remains false, native output is isolated, and
production is unchanged. Controlled GPU transport evidence is documented in
`secondary-origin-point-frame-2026-11-10.md`, `secondary-glass-air-2026-11-10.md`
and `secondary-water-air-2026-11-10.md`; the NEW pruned host bank has not received
a game-image/FPS or native-window acceptance merely by passing Naga.

Before default promotion verify actual host-bank GPU outputs, optical adaptation
ordering, representative ordinary views and measured cost. Wet ordered air
segments and glass transmission through water remain incomplete. The user's
daytime ground-stars frame remains unreproduced; this integration is not its
claimed fix. No Chrome tabs were manipulated or application restarted.
