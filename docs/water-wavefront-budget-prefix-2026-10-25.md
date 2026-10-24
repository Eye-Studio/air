# Reuse Exact Budget-Ended Traversal Prefixes

Experimental staged nearest remains default OFF. This component is based on
`c712c332`; it is not the public game or full lake/platform acceptance.

## Method And Invariants

`engine/water/nearest-wavefront-contract.mjs` adds a shared validation predicate
for collected query contexts. Phase2 means complete traversal and zero reserved
count lanes. Phase4 means a fully published FIFO prefix stopped by a configured
budget: counts.z=1 requires visits==spec.z, counts.z=2 requires tested==spec.w;
counts.w remains zero. Query/link/final-hit strides remain 112/24/96 bytes.

`shaders/webgpu/water-nearest-wavefront.mjs` publishes phase4 ONLY at the two
canonical budget exits. Triangle exhaustion is checked before incrementing the
next candidate attempt. Visit exhaustion requires pending nodes after the loop.
Completing naturally exactly at a limit is still complete phase2, not UNKNOWN.
Invalid geometry/topology/authentication and FIFO overflow retain the old exact
fallback; they are not certified merely because a counter happens to be large.

`shaders/webgpu/water-nearest-wavefront-candidates.mjs` consumes phase4 contexts
with the same authenticated lineage, origin, per-candidate counts and published
result bit. Resolution MUST process the entire prefix in canonical FIFO order:
an earlier precise UNKNOWN or interval tie takes precedence and retains that
candidate's stop counters. Otherwise a phase4 prefix returns zero UNKNOWN payload
with the budget-stop counters, even if the prefix contains a HIT. It cannot
publish HIT/CLEAR for an incomplete query. Empty prefixes obey the same rule.

The canonical nearest query and fallback source are unchanged. No budgets,
distance bounds, quality, precision tolerances or triangle layout are reduced.
No new CPU readback, queue allocation, submission or lease/lifetime rule is added.

## Real GPU Tests

Build app `6ace3cb2fe`, character `a444039c29`, styles `fc33aee7e2`; actual
Chrome/NVIDIA Ampere, same reused tab. Fixed game QA: Hs3m, time12.5s, canvas
1689x1221/internal844x610, pixelScale2, AA/reflections ON, SSR OFF, fixed camera.

Normal game queue: 1,655 records / 36,410 defined words bit-exact against the
independent original query in the SAME parent encoder. All SIX full HDR/GBuffer
fingerprints match the earlier control. Reservations15,770/capacity65,536,
fallbacks ZERO (previously one), overflow ZERO. Implicit alignment padding is not
an acceptance target; comparator excludes only implicit words14/15 per record.

Forced capacity one: 1,654 overflow reservations/original-query fallbacks.
Again all 1,655 records / 36,410 defined words and all six full texture hashes
match. This exercises actual fallback, not a mock or assumed branch.

Standalone `tests/water-wavefront-prefix-gpu.mjs` runs ACTUAL shared collection,
precise candidates and resolution versus canonical nearest on the SAME mesh.
39 queries cover three geometry modes (unique hit, tied faces, edge UNKNOWN),
visit and triangle budgets, early precise UNKNOWN/tie before later exhaustion,
HIT before exhaustion, empty prefixes, and natural completion exactly at limits.
All 39 records / 858 defined words match; 12 visit stops, nine triangle stops,
18 complete traversals. Removing both final-prefix stop checks produces 90
wrong defined words, caught by the unchanged comparator. The fixture seeds the
same GPU interval affine launch directly; it does NOT test admission auth.
Bounds are CPU-refit once and shared by both GPU queries, not a GPU-refit test.

Resolver-only harness: 54 cases and FIVE real guard/counter shader mutants pass
on actual GPU. Final extra mutant incorrectly accepts a triangle-stop reason
before reaching its configured budget. Cursor provided the six positive/three
malformed phase4 cases and CPU oracle test; coordinator reviewed/integrated,
added the extra malformed case/mutant and the full collector GPU harness.

Reproduce standalone checks with `node tools/build-water-wavefront-probe.mjs`,
then trusted HTTPS pages `/tests/water-wavefront-prefix-gpu.html` and
`/tests/water-wavefront-resolve-gpu.html`; use their Run buttons.
Raw displayed evidence: `docs/water-wavefront-prefix-evidence/`. Files marked
`final` are the expanded 39/54-case harnesses, not the preliminary 36/53 runs.

## Measured Fixed-Frame Performance

All measurements disable reference execution; 120 accepted serial parent frames,
same fixed QA settings, all56/56 GPU pass scopes timed, no omitted/invalid scopes.

| Revision / Run | Median GPU ms | p95 GPU ms |
| --- | ---: | ---: |
| Previous counters, c712 implementation |26.312704|27.5939328|
| Budget prefix |24.150016|25.296896|
| Budget prefix repeat |24.117248|25.0413056|

About 8.2-8.3% lower median parent frame time. Exact fallback pass falls from
2.031616ms median to zero median / 0.065536ms p95. This is not display FPS,
cold compilation, live FFT-inclusive frame time, independent GPU-clock capture,
M4/native/VR performance or the 10ms target. Still PERFORMANCE FAIL for that goal.
Other passes and child-clearance remain expensive; do not add per-pass medians
and call that a full-frame distribution. Web build passes with the two existing
terrain CommonJS-in-ESM warnings. Compilation is still long; not fixed here.

## Review And Open Gates

Cursor job wavefront-budget-fixtures-20261025-7dcd2990 completed169.2s/exit0,
three allowed files/no violations, four selected CPU tests passed. Only its two
functional fixture/test changes were integrated; the third was a comment.
Independent Codex source review completed with no findings. It did not compile,
dispatch or measure GPU; coordinator runtime evidence is separate.

Current LIVE oracle snapshots (reference execution ON; not performance data):

| Queue Serial | Requests | Defined Words | Fallbacks | Changed Words |
| --- | ---: | ---: | ---: | ---: |
|334|4363|95986|0|0|
|1552|435|9570|0|0|
|2900|1188|26136|0|0|

All 5,986 records / 131,692 defined words exact. First snapshot includes 37
records reaching the configured visit limit while retaining zero fallbacks;
this aggregate count is not by itself a per-record stop-reason proof. Status
advances past 265s / 3,090 accepted frames, no browser errors/geometry rejection.
Actual image inspected with large QA overlays. Three record snapshots do not
compare every live frame or establish final post/underwater/shore image quality.

Selected component:173 PASS/zero skip/failure, including actual Naga. Assembly
and web build pass separately. Clean selected Git-tree export:145 PASS,
28 explicit Naga-unavailable skips, zero failures. All94 manifest closure blobs
match the tested primary exactly; scoped knowledge changes do not bulk-overlay
unrelated dirty documentation. Both workers
are terminal/closed; temporary4202PID28400/session38242 stopped after menu return,
ordinary4173PID27048 preserved, sameChrome tab restored to ordinary4173/menu.

No public deployment is implied. Full optical recursion,
shore crests/foam/spray/wetness, underwater image quality, small-volume liquid,
native/M4/VR, scene integration and complete performance gates remain OPEN.
Next target is child-clearance cost and broader live image/performance acceptance,
not another epsilon, reduced budget or optimistic treatment of UNKNOWN.
