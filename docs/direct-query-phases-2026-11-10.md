# Empty Local Query Phases

## Implementation

`shaders/webgpu/ray-direct-query-composer.js` exports the explicit compiler pass
`optimizeClearQueryPhases(graph)`. It accepts the A+B initialization graph and
removes only the headlamp's first body occurrence and each line emitter's second
body occurrence. Schedules become18 instead of19 for headlamp-only capacity and
50 instead of59 for nine-emitter capacity. All18 WGSL modules, catalog, bindings,
464B ABI, sample positions, source visibility and completion reducers are unchanged.

The head producer stores character-pending3 (or primitive-blocked1), never
body-pending2. Its character query can then publish2, so the LAST body occurrence
is mandatory. Line emitters start2 or3; their first body query consumes2 and
publishes3/1/0, then character consumes3 and publishes4/1. The LAST body occurrence
cannot consume a pending lane. Near-source clear4 remains a guarded no-op.

The pass checks actual producer cursor/call kinds, exact sample load/store and
state mapping, the LOCAL body guard (not the similar Sun branch), and character
load/transition. Missing prerequisites, altered contracts and double application
reject. Manifest marker:
`queryPhasePruning={version:1,headlampFirstBody:false,lineSecondBody:false}`.
Shared depth/source-demand policies preserve surviving occurrence identity.

This is NOT wired into `composeOptimizedClearDirectTransport`, which still emits
A+B. RHI/native exports, three default query flags and public runtime are unchanged.
No new user setting or backend-specific shader is introduced.

## Executed Evidence

- Local child6412: exit0/9.451s;32cases,26bit-exact RGB F32 positives and six
  invalid-work controls. Three/eight line emitters, F32 mode/source boundaries,
  real character query math with a triangle-BVH case, body blockers and
  near-source.039/.04/.041 are covered. Raw clear-only poison witnesses0/68/0.
- Full child34836/session96709: exit0/147.213s;56bit-exact F16 outputs across
  seven modes against the original five-stage baseline. Real traced primary
  house/floor/sky inputs and baseline source authenticate against the original
  pinned archive. Actual dispatch XYZ and raw timestamps are retained. Active
  headlamp owner commands38->36 per two tiles; disabled-head commands remain32.
- Full probe validates18actual candidate WGSL modules through Naga and creates
  their D3D12 pipelines. No browser/native-window image or whole-game FPS claim.

`tools/pack-query-depth-evidence.mjs` independently checks pruned schedules,
source bytes against the prior initialization contracts, F32 depths/source masks,
actual command receipts, every output/timestamp, local error controls and NaN
words. This milestone runs NEW local GPU evidence, not inherited A line results.
Historical depth/demand/A/B verifier branches remain tested without repinning.

Archive `docs/evidence/direct-query-phases-20261110/qualification.zip`:
17,525,967B; SHA256
`c8417d46eabf7d95745fecb7dc45c3af0eb565a37372fddb41ceac473566fff4`.
Current-source tests reproduce the executed modules/schedules. Additional
source guard tightening after capture changes NO emitted WGSL or execution.
Forgery tests reject extra command omission, a reauthenticated lost character
phase, or changed poison words with an unchanged claimed witness count.

Reproduce in fresh owned directories, one GPU child at a time:

```text
node tools/direct-local-query-bounded.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js .air-agents/NEW-line lit-phases
node tools/direct-solar-query-bounded.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js .air-agents/NEW-frame directional-phase-cost
node tools/pack-query-depth-evidence.mjs .air-agents/NEW-frame NEW-evidence .air-agents/NEW-line
node --test tests/direct-query-phase-pruning.test.mjs tests/query-phase-evidence.test.mjs
```

## Cost Rejection

Same-session original -> candidate median GPU milliseconds:

| Mode | Original | Candidate | Budget |
| --- | ---: | ---: | --- |
| Hard0 | 2.589 | 3.408 | Fail |
| Sampled2 | 3.441 | 3.703 | Pass |
| Analytic3 | 1.311 | 2.130 | Fail |
| Headlamp off | .524 | .983 | Fail |

Budget remains candidate <= original*1.10+.15ms. Fewer dispatches do NOT establish
a speedup. These Direct-only measurements do not prove isolated FPS; Chrome and
all GROUND tabs stayed untouched as explicitly required. Do not compare separate
turn medians as a controlled A/B improvement. Pipeline times are warm/current
driver observations, NOT portable cold-start guarantees: original Prepare54.9s,
Local35.2s, Sun22.2s; candidate shared body7.2s in this capture.

Overall cost is still rejected, so there is NO activation or deployment. Selected
LAN/public b522636f7 and the running HTTPS4173 server are preserved. Full goal
remains active. Next work must reduce real inter-pass memory/queue cost, not add
another collection of tiny stages: ordered per-ray body/character fusion is a
candidate; analytic-Sun body and large-radius SkyView omission remain unimplemented.
Never skip local lighting merely because sources are off: it also owns ambient
and emission. Full-suite/native terminal receipts belong in the handoff below.

Next source-audit lead (NOT implemented/qualified): local body queries call
`intersectGravityBody(origin,direction)` and only AFTER obtaining a root compare
with `sample.distance-.02`. In `shaders/webgpu/ray-intersections.js`, the global
distance wrapper calls `intersectGlobalReliefDistance(...,.01,1e12)` and local
terrain also receives1e12. The marcher in `shaders/webgpu/global-relief.js` already
accepts maxT and terminates at tExit. A finite-light visibility-specific range
could avoid tracing far behind a nearby emitter. It needs independent shadow
boolean correctness at .015/.02/.04 thresholds, inside/near-surface/patch seams,
masked sphere roots and all relief tiers: clamping the last march segment may
change its approximate root, so do not assume bit-exact shadow classification.
Sun/sky rays are NOT finite local-light segments. This is a source observation,
not a measured cause or permission to replace real geometry with a sphere.

## Final Checks

Root `npm test`:6516tests,6478PASS,38skipped,0fail in340.609s; session6645exit0.
Then serial offline `cargo check --manifest-path native/Cargo.toml --bin gl-native`:
PASS30.16s,58existing warnings,session89247exit0. Assembly/name check PASS.
After adding stricter immutable local input/reference authentication, all17
historical/current evidence tests PASS10.076s,session87428exit0. No source pins
or prior archives changed to make those checks pass. Root bundle build was NOT
run because it overwrites selected LAN dist; this is not browser visual or
native-window acceptance. Mill review worker is closed; all owned GPU/test
processes are terminal. No user Chrome/tab or system security setting changed.
