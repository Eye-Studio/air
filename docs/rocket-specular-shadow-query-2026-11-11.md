# Rocket Specular Local Shadow Queries

**REJECTED for default promotion: exact active images but observed frame-cost regression.**

Later same-device ABBAAB qualification alsoFAILS: hard8median+9.82%, hard4+8.30%,
with exact60images and completecleanup. See
[retained pair](rocket-specular-retained-pair-2026-11-11.md); do not repeat that
completed experiment or enable the candidate based on the sequential results.

## Scope And Implementation

This is an isolated, default-OFF dry compact Specular candidate, NOT a released
browser 3FPS fix. Root pure builder starts at bd5ef58a6; shared-tail refinement
is14911e1ec. Integration is in `.air-agents/specular-local-query-candidate-20261111`,
branch `codex/specular-local-shadow-queries`, based on selected3b4a1a234.
Its exact candidate host integration is commitd448323; all source hashes were
captured before GPU work and authenticated before archival.
Never copy the unrelated research RHI wholesale into production.

`shaders/webgpu/ray-specular-shadow-query-builder.js` transforms the canonical
384B record into448B: nine numeric blocked masks and five lane results. Seven
unique pipelines schedule at most nine query(z5)/reduce(z1) pairs before local
lighting. The existing header pad is the emitter cursor. All consumed lane
outputs are initialized; reduce owns masks/cursor; local lighting owns color.
Solar/compose and the original leaf flags retain their canonical meanings.

Candidate RHI uses packed f32 uniforms35/90/13/18 for headlamp/linecount/global
shadows/reflection shadows. Inactive query/reduce pairs are omitted, not merely
dispatched to return. No active local light requires only the original five
executions per tile. Mask validation happens before snapshot allocation or
encoder mutation. The default384B/five-stage path remains unchanged; wet and
nonboolean admission reject. No new bind group is introduced.

Canonical ray origins, sample positions, shadow modes, primitive visibility,
near-light slots and analytic-line character-only policy are retained. Query
V1 still placed heavy geometry inside sampling calls. V2 records the selected
ray in invocation-private variables and evaluates it at one shared main tail;
the character/body phase order and kinds remain unchanged.

## Initial Hardware Result

Owner17080, RTX3060Ti/D3D12, terminal0/no deadline,312.3766s including cleanup.
Actual pair field, Rocket rigid mesh, core and reflections ready. Three final
rawRGBA images match retained canonical UI control exactly. Horizon PNG inspected.
No GPU errors or texture warnings; pipeline cache16entries/pending0 at retirement.

| View | GPU Median / P95 ms |
| --- | --- |
| Ground |5.636096 /5.701632|
| Horizon |11.272192 /11.337728|
| Sky |2.686976 /2.752512|

Each has12warmup/28measured frames, render512x320/display1024x640. This is an
idle sequential comparison, NOT paired performance acceptance or browser FPS.
No active emitter control was run in this FIRST capture.

Pipeline operations: local Specular410ms versus the old retained107139ms;
new query75159ms; Solar67089ms; unchanged Direct97167ms. The query wait overlaps
Post tile-neighbor waiting from149881.3513ms to225037.1691ms. Do NOT sum these
operations or attribute all the latter wait to the small post shader itself.
These are observed asynchronous pipeline waits, not isolated compiler CPU or
cold-cache measurements. Total startup is not qualified as faster.

## Shared-Tail Hardware Result

Owner25656, terminal0/no deadline,221.3826s including cleanup. Query5533ms,
local439ms, Solar37130ms; these are sequential-run operation waits, not an
isolated cold-cache compiler comparison. Idle3viewRGBA is exact against V1 and
canonical control. All ten active-light cases completed40frames each, no GPU
errors/warnings, repeated state0/6 exact. Sixteen cache entries/pending0 at exit.
Real images/field/source bytes are in case`planned-v2`; no new sampler/ABI change.

The controls include0/4/8line emitters, headlamp0/25 and modes0/1/2/2.5/2.75/3.
Their measured full-frame costs range from roughly9ms idle to126ms with four
multi-sample line sources. This is a deliberately heavy diagnostic, not the
ordinary Rocket preset, and a good compilation result does NOT excuse that
cost. Canonical comparison below qualifies fidelity, not promotion.

## Canonical Active-Light Comparison

Selected production owner22816, terminal0/no deadline,319.6833158s, no GPU errors
or texture warnings;14cache entries/pending0. Original Specular local103908ms,
Solar38030ms. This is an independent later sequential run, not isolated compiler
CPU or cold-cache proof. Same real terrain/poses/light packets and40frames/case.
All ten final rawRGBA images are EXACT, including the repeated0/6state.
Active-vs-idle changes369754pixels in BOTH variants.

| Case | Canonical Median ms | Candidate Median ms |
| --- | --- | --- |
|8lines, hard, headlamp25|72.613888|77.332480|
|8lines, analytic3, headlamp25|16.842752|21.692416|
|4lines, sampled2, headlamp0|122.486784|125.632512|
|4lines, analytic2.75, headlamp0|9.961472|12.648448|

Analytic3 and2.75 medians regress28.79%/26.97%; several medians/P95 exceed5%.
This already prevents promotion. The sequential comparison is NOT an ABBAAB
performance qualification, and external user-tab load remains uncontrolled.
Do not repeat the same candidate to obtain a better tail or hide the failed gate.
The existing canonical four-line sampled mode itself costs~122ms at this target;
that is a concrete heavy workload, NOT proof that the user's ordinary3FPS uses
these settings. Do not call this a terrain-only or browser regression diagnosis.

`tools/rocket-specular-light-evidence.mjs` verifies exact light packets, raw image
hashes/lengths, PNG agreement, state sequence, stable repeat, active-light witness,
all timings/resource counters and measured28frame distributions. It always
labels the sequential result as non-promotion. Raw capture tests recompute
`light-comparison.json` and reject altered settings/packet/samples/output.

## Evidence And Remaining Gates

### Absent-Character Demand Revision

Pure builder4c2e8daef and isolated host96556e80d add a conservative absence proof:
analytic LINE mode strictly>2.5 needs no query when there is no negative BVH tag,
rounded capsule count, or canonical fallback collider. Helpers are source-drift
guarded. Sampled modes<=2.5 and headlamp body shadows are unchanged. Shader
emitter count and CPU schedule both derive from the same packed f32 values:
mode14, character tag98/triangles88/radius87, plus existing light/shadow fields.
Final cached line visibility returns clear BEFORE any uninitialized mask read
in this provably empty case. A disappearing character cannot leak stale masks.

Owner4848 terminal0/no deadline,219.9325522s. Actual same real field, three idle
and all ten active images remain EXACT. Query5250ms/local497ms; cache16/pending0,
no GPU errors/warnings. Captured case`demand-v3` and `demand-comparison.json` retain
all sources, field, state transitions and timings. No unchanged canonical rerun.

| Case | V2 Median ms | V3 Median ms | Canonical Median ms |
| --- | --- | --- | --- |
|8lines, analytic3, headlamp25|21.692416|17.432576|16.842752|
|4lines, analytic2.75, headlamp0|12.648448|10.092544|9.961472|
|8lines, hard, headlamp25|77.332480|77.201408|72.613888|

The analytic regression shrinks from28.79%/26.97% to3.50%/1.32%, without changing
light transport. STILL not promoted: hard case0 median+6.32%/P95+6.49% and idle
P95+8.82% exceed5%. These sequential runs are not a controlled ABBAAB acceptance;
do not round away failures or rerun unchanged seeking a different tail. Live
character-present GPU transitions and full browser/native acceptance remain open.
Host tests use the actual uniform writer, including f32 mode rounding, character
appearance/disappearance, BVH/capsule/fallback and unindexed-triangle behavior.
V3 candidate full suite3646total/3567pass/79skip/0fail,54.910s; root focused20pass
including Naga/raw GPU checks. Logs and hashes are in`demand-checks.json`.

Next useful qualification is same-device retained-owner paired measurement or
actual producer/sampling-cost reduction, not default activation. Keep both RHI
owners alive if pairing so identical pipelines can share the device cache;
bound resource lifetime/memory explicitly and include all ten states. Do not
pretend the current harness's sequential owner runs are that paired experiment.

`docs/evidence/rocket-specular-shadow-query-20261111/capture.json.gz` uses two
SHA-pinned parent CAS archives. Case`idle-v1` retains actual owner, logs, raw
field/images/settings/readiness/timings plus every captured renderer source.
The archive tool rejects changed sources and refuses replacement of a case.
`tests/rocket-specular-shadow-query-capture.test.mjs` independently validates
source bytes, real field, all frames and exact raw reference equality. Ordinary
UI evidence admission rejects the explicitly marked candidate.

Root final focused19pass/0skip includes all seven Naga modules and authenticated
GPU evidence. Candidate host tests cover idle/1/5/9emitters, tile-major order,
z depths, separate views and malformed masks. Transport/lifecycle29pass.
Candidate full suite3645total/3566pass/79environment skips/0fail,53.655s.
The initial full run had two missing-environment failures: borrowed node_modules
and existing BMNG imagery tiles were absent. Junctions restored those existing
inputs; targeted21pass and the subsequent full run are retained along with the
original failure. `checks.json` pins all three compressed logs. Assembly checks
also pass. No frontend build or Cargo build was run for this rejected QA-only
candidate; native behavior and production build/visual gates are not qualified.

The shared-tail revision now has actual GPU compilation and canonical idle/active
image fidelity. Frame cost prevents promotion; ordinary browser workload,
character receiver and native integration remain unaccepted. Next work must
reduce producer/sampling/scratch cost, not enable this candidate on compile-time
evidence alone. User tabs are untouched; no production deployment follows this QA.
Public/LAN remains runtimee0dab0cefe1661d4f7b7382e7f2c0a26b7cbeccc.

Reproduce ONLY a changed candidate, with existing Dawn index/complete checkout,
one owned job at a time and trusted HTTPS4173. AuthoredUI control admission uses
`AIR_ROCKET_CAMERA_RESIDENCY=1`, `AIR_ROCKET_VIEW_SWEEP=1`,
`AIR_ROCKET_UI_LIGHTING=1`, `AIR_ROCKET_SPECULAR_LIGHT_CONTROLS=1` and
`AIR_ROCKET_SPECULAR_SHADOW_QUERIES=1` for candidate/0 for canonical reference.
Run `tools/rocket-rhi-frame-gpu.mjs <dawn-index> <fresh-output> <checkout> <origin>`.
Never rerun the unchanged rejected variant to cherry-pick favorable timings.
