# Staged Primary Sky Queries

## Implementation

`shaders/webgpu/ray-direct-sky-query-builder.js` lowers a clear, dry, ordinary
compact Direct graph into initialize -> biased view root -> Sun-ray preparation
-> Sun roots -> sky resolve -> unchanged local/solar/compose. Its shared view/
Sun body module contains one canonical `intersectGravityBody` call. The two
stage IDs reuse identical code/layout; dispatch Z is1 for view and13 for Sun.
Prepare, Sun preparation and sky resolve have no reachable body-query closure.

Public source API: `EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport`
and `getStageCatalog`. This is NOT yet selected by ordinary browser/native
hosts. No app default, menu setting, public deployment or game startup fix is
claimed. Native export, per-bank selection and ordinary runtime acceptance are
required next. Water, clouds, deferred sky, noncompact and lens-sample ABIs reject
rather than lose features. Existing source/renderer defaults remain unchanged.

Scratch:464B/pixel,29MiB at256square, reused tile-major through existing16B tile
parameters. Prefix color/solar offsets remain0/12. Header viewRoot16, viewReady20,
phase24, requested28, error32, expected-mask36;13queries at48, stride32. Each query
contains origin0, root12, un-biased OD position16 and state28. No extra binding or
full-screen cache is introduced. Larger records can affect later stages; the
full graph's frame/memory cost remains a separate acceptance gate.

View clipping preserves the radius<=1 biased fallback. Camera-Sun OD starts at
cam+localUp*bias, while its intersection ray adds a freshly normalized SECOND
bias; do not replace this with cam+2*up*bias. Scatter origins use canonical shell
clipping and midpoint arithmetic. Density integration and sky composition are
literal canonical functions with root substitution only.

Explicit slot0 is camera-Sun; slots1..12 are scatter. Critically, atmosphere
enable ==.5 skips camera OD but still runs scattering, so a conditional cursor
would be wrong. Active mask1 is camera,8190 scatter,8191 both. States0inactive,
1pending,2completed,3consumed,4invalid; phases0view/1Sun/2resolved. Missing/stale/
nonfinite results cannot become visible roots. Resolve latches error and blackens
invalid sky instead of accepting incomplete light transport.

## Actual GPU Evidence

Official Dawn0.6.2/D3D12, RTX3060Ti, driver32.0.16.2114. No driver/security/cache
settings changed. One owned GPU child at a time; all are terminal. Chrome was
not closed; pending permission from the earlier question remains unanswered.
No isolated FPS claim is made under the previously observed competing GPU load.

- 15controlled33x17sky cases: day/night/grazing/orbital height, atmosphere
  0/.49/.5/.5000001/1 and body radii.49/.5/.75/1/1.00000012. Synthetic primary
  misses are explicit; no ordinary scene claim for these controls. All outputs
  match canonical GPU prepare/compose bit-for-bit. Predeclared allowance was
  one positive F16 ULP, observed maximum0; alpha remains1.
- 6actual bad schedules: omitted view/Sun-preparation/Sun-body/resolve, truncated
  Sun Z and seeded stale initialization. Every one rejects completion at all
  561pixels. Atmos-off valid cases correctly require zero solar slots.
- Complete actual Earth/ETOPO primary and tiled Direct owner at320x192:16outputs
  across four headlamp modes match every retained canonical word, including
  floor/house/light witnesses and two unequal tiles. Placeholder materials;
  no actor, post/optics, presentation or native-window acceptance.
- All9generated modules pass Naga. All active graph modules execute through actual
  Dawn pipeline creation; shared body code is reused, not recompiled per ID.

Controlled sky compiler observations: canonical prepare51.048s; new init55.9ms,
shared body11.729s, Sun prepare54.7ms, resolve191ms and compose46.9ms (about12.08s
total). Not a controlled cold-cache ratio or whole-game startup measurement.
Full Earth probe still spent55.91s in local lighting and38.31/14.29s in solar
visibility/color; these remaining closures mean the application's long loading
is NOT solved by this checkpoint. Do not promote the partial sky number as that.

## Reproduction And Integrity

`tools/direct-sky-query-gpu.mjs <dawn-index> <fresh-output>` uses retained real
geometry/terrain packets and runs the canonical comparison. Optional third
argument is an authenticated prior successful folder: reuse its canonical
pixels while recompiling candidate pipelines for new negative controls.
Naga preflight of every candidate module precedes slow driver compilation.
Use an owned child deadline; don't leave native async compilation orphaned.

`tools/direct-shadow-frame-gpu.mjs <dawn-index> <fresh-output> sky` runs the complete
candidate graph against the retained canonical full-frame oracle, not a newly
timed canonical workload. Inputs, primary images and source bytes must match.
`tools/pack-direct-sky-evidence.mjs` verifies all packets, outputs, masks, control
failures and raw full-frame timestamps, then content-deduplicates evidence blobs.

Archive `docs/evidence/direct-sky-queries-20261110/qualification.zip`:12320129B,
SHA2565168b7111b04e5272954b15a1a3ca599f70cab441465549a35659e896a48369e.
It includes positive, negative and full-frame source/input/output/owner records.
Current factory WGSL equals executed module bytes; later JS drift guards and
stageOrder capitalization repair are CPU-only, not relabeled GPU execution.
The verifier's forged-completion test updates the forged blob hash too, so it
exercises the protocol check rather than merely failing archive authentication.

First probe failed WGSL parsing on reserved `active`; it is retained locally as
rejected, not hidden as a driver stall. Renamed `skyRequested`, added Naga
preflight and serialized compiler diagnostics. Positive child4348 exit0,
controls32164 exit0, full-frame27012 exit0. Independent Cicero review identified
the .5 condition and sampling/Sun/up drift guards; all fixed, reviewer CLOSED.
No paid Cursor retry (breaker closed). Focused19tests PASS; full root suite
6295tests/6257PASS/38skip/0fail297.74s, existing session34215 terminal exit0.
Local log `.air-agents/direct-sky-queries-suite-20261110.log`. Standard assembly/
name checks also pass; they are not the new graph's GPU qualification.
`cargo check --offline --manifest-path native/Cargo.toml --bin gl-native` passes
in25.94s with58existing warnings. This validates active generated/native code,
not execution or export of the new candidate. No browser build overwrote the
verified selected LAN distribution.

## Next Required Work

Wire source-bank-specific catalogs/resources into browser and native export,
preserving lazy cloud/water/camera feature switching and immutable per-eye data.
Measure complete-frame cost on a controlled GPU before default activation.
Continue extracting local/solar root closures, reusing the existing canonical
body-query service where resource contracts permit; do not fork intersection
math or add atmosphere approximations to hide compilation. The overall goal
and actual NVIDIA application startup remain OPEN.
