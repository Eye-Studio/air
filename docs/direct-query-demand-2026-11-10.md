# Inactive Local Query Demand

## Implementation And Invariants

`shaders/webgpu/ray-direct-query-composer.js` adds `getQueryDemandRules` and
`resolveQueryDispatchMask`. All WGSL, pipeline identities,464B record and sample
math remain unchanged. The policy permits skipping ONLY occurrences of
`directShadowBody` and `directShadowCharacter` for a provably inactive source.
There are three query occurrences per emitter (body/character/body).

Headlamp is inactive when the actual uploaded F32 intensity at word35 is at or
below `Math.fround(.001)`, matching the WGSL F32 literal rather than JS double
`.001`. Line source1..8 is inactive only beyond a known integral F32 count0..8
at word90. Shader count is `i32(characterParams.z + .5)`; valid integral inputs
agree exactly. Unknown, nonfinite, overflowing, negative/out-of-range or
fractional line counts retain all line queries. A known inactive headlamp can
still be omitted independently of unknown line state. Unknown policy returns
null/full scheduling, not guessed visibility.

The producer always publishes prepared emitter/count/factor; inactive source
returns with count0. Thus body/character would immediately return without
writing any query state. The reducer MUST still run to complete the emitter
cursor and preserve errors. `directLighting` MUST still run: it includes ambient
and material emission. Sun, sky, surface-air, prepare/compose stages remain
mandatory. Do NOT generalize this optimization into skipping local blocks.

`rhi/webgpu.js` copies actual uploaded F32 words35/90 into per-view demand,
`webgpu-frame-targets.js` forwards it only to Direct, and the cached graph owner
uses its matching immutable policy. `rhi/webgpu-glass-transport.js` validates a
unique known `optionalStageIds` allowlist at creation, and complete per-occurrence
boolean masks before allocations/callbacks. False is forbidden for mandatory
IDs. Mask and depth arrays are copied at original indices before filtering;
indirect eligibility and fallback use only retained effective stages/depths.
Default/no-resolver behavior and tile-major bindings/order stay unchanged.

Native isolated clear exports contain `queryDemandRules` from the SAME JS source;
stock/cloud exports are unchanged. This is a shared export contract, not
ordinary native-window consumption or Vulkan/Metal runtime acceptance. Existing
all3query capabilities remain OFF by default. Public runtime b522636f7 unchanged.

## Actual GPU Evidence

Full owner child21120/session95843 exited0 in26.875s. Both banks use identical
18WGSL modules and mode-bounded depths; candidate additionally masks inactive
queries.56full F16 outputs across7modes match; four modes also match the retained
canonical archive. Raw per-dispatch XYZ is recorded and verified, not inferred.
Headlamp-off mode changes38->32commands over two tiles and1,904,640->1,720,320
launched invocations; active-headlamp modes retain38commands. This fixture has
no line-light capability and does NOT measure full-frame line performance.

Line child8960 exited0 in9.425s.29cases:23RGB-F32 exact positives,6invalid-stage
controls. Cases cover zero/one/multiple/all8lights, head-only/line-only/no-light,
shadow boundaries, source intensity at/above/F32-rounded-to .001 and fractional
line count fallback. Actual positive command IDs, original occurrence indices
and depths match the independent policy. Body/additional-source witnesses204
channels each remain live.

| Controlled Local Case | Commands |
| --- | ---: |
| All8lines + headlamp | 46 |
| Headlamp only | 22 |
| Three lines, no headlamp | 28 |
| No local sources | 19 |
| Headlamp at/rounded to threshold, no lines | 19 |
| Headlamp above threshold, no lines | 22 |
| Fractional line count, unknown lines retained | 43 |

Archive `docs/evidence/direct-query-demand-20261110/qualification.zip`,15,399,581B,
SHA256 `79950fc97de950620fe032759991e912f29291d4148ac2003532de95a35edc81`.
`tools/pack-query-depth-evidence.mjs` accepts the old depth proof unchanged and
the new demand proof with strict separate expectations. It authenticates raw
packets/shader/output/timestamp pins, replays captured policy and independently
checks thresholds, masks and actual dispatch receipts. Positive line cases
verify command receipts; negative cases retain raw error-state rejection.
Current-source and fabricated mandatory-skip/rounded-threshold receipt tests pass.

```text
node --test tests/query-demand-evidence.test.mjs tests/query-depth-evidence.test.mjs tests/direct-query-demand-policy.test.mjs tests/transport-dispatch-mask.test.mjs
```

21PASS; policy/host15PASS and native/owner22PASS including72actual candidate WGSL
modules through Naga. Bernoulli owner/mask/depth/binding23PASS; independent
verifier extension reviewed, worker CLOSED. Assembly/name validation PASS.
Whole-root/native gates are recorded below after serial completion.

Root6412tests/6374PASS/38skipped/0fail in311.472s, session67301 terminal exit0
(`.air-agents/query-demand-full-tests-20261110.log`). Then serial offline
gl-native check PASS15.33s/58existing warnings, session3620 exit0
(`.air-agents/query-demand-native-check-20261110.log`). Default native generated
WGSL checked, not runtime consumption of opt-in demand. No owned GPU/worker/
test process remains live. No production build replaced selected LAN dist.

## Limits And Next Work

These are fewer commands/invocations, not isolated FPS or a cold-start speedup.
Chrome remains open as instructed. The baseline is the prior shared graph, not
the original5stage canonical; its cost rejection is still unresolved. No default
promotion, deployment, ordinary browser visual or native-window claim follows.

Producers/reducers still run for absent emitters. Audit their unconditional
five-sample clearing before another compiler-only split: skipping read-only
inactive queries does not remove their storage traffic. Any initialization
change must prove that count/state guards prevent stale/poison reads, preserve
readiness/errors and retain immutable historical proof through exact source
reconstruction, not repinning old archives. Then compare the changed graph
against the original canonical cost and whole-frame/startup gates.

Source audit: the local prepare's five resets call `directLocalStoreSample`.
Each writes one32B query plus4B distance in a separate slot before live samples
are stored again. That is180B of source-level reset stores per ordinary pixel
per emitter, including absent emitters. This is NOT measured external-memory
bandwidth: compiler/cache behavior can differ. Before removing resets, prove
that all live lanes are fully written or clear-state-only lanes cannot read
stale origin/direction/distance, especially the <=.04 near-source early return.
