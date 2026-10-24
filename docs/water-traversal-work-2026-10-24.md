# Actual Parent Traversal Work

## Instrumentation

`engine/water/triangle-traversal-diagnostics.mjs` instruments the exact nearest
function only when `workDiagnostics:true`. Existing unused f32 pad/pad2 lanes in
the80B WaterTriangleNearest record count actual node-box calls and actual
post-triangle-box candidate-intersection calls. Early UNKNOWN retains counters;
final HIT copies total counters with visits/tested, not only the winning face.
Counts<=65536 are exact f32 integers. No new storage ABI, bindings, buffers,
atomics, traversal branches or changes to geometry/ranges/budgets.

Shared routing: nearest factory -> cascade query -> admission owner -> reflection
queue. Browser integration uses explicit QA `lakeTraversalStats=1` through the
lake adapter and RHI preparation. Defaultfalse emits the SAME original WGSL.
Original parent query hashes, default/folded respectively:
698cfb7cad6963af027ae94c32033a21ba70127fbfd59a9f6858de70d2354130,
af733bef810533adc49527ea3d5868c5cfa046684d44c5575fc798757a3b8557.
Compared against the1fa74cb5 component export before pinning; historical nearest
function hash remains eac032... . Normal frames add no counter instructions or
readbacks. Startup JS imports and manual read summaries are not claimed free.

`engine/water/traversal-work-profile.mjs` summarizes ALL endpoint-candidate
records, not eight selected samples. Queue inspection checks existing captured
owner/serial/slot/result stamps before decoding pad lanes. Strict integer,
configured-limit and node<=visits/candidate<=tested validation rejects corruption
without clamping. Ordinary inspection reports visits/tested only and never
interprets padding as counters. Summary is CPU work after an existing manual GPU
copy; existing validation/fence/producer/retirement gates remain intact.

## Actual GPU Results

Same existing Chrome/NVIDIA Ampere tab, visible/focused; canvas1689x1221,
internal844x610,pixelScale2,AA/reflectionsON,SSRoff,Hs3m,fixed12.5s.
Control query: existing lake QA route with geometry reflections/wave/sky enabled.
Instrumented query adds ONLY lakeTraversalStats=1. Use Read reflection queue.
Parent-nearest scope ONLY (not child-clearance counts or GPU timings):

| Metric | Total | Median Per Query | p95 | Max |
| --- | ---: | ---: | ---: | ---: |
| Node visits |257087|153|189|256|
| Leaf candidate attempts |407195|224|448|896|
| Actual node-box tests |250465|149|185|252|
| Actual precise triangle calls after box |15741|9|17|53|

1655records/1655started; states6UNKNOWN/140CLEAR/1509HIT. One query reaches its
configured visit limit, none reaches triangle limit. Reaching a limit is not by
itself proof of exhaustion. Leaf attempts include parent-face skip and checks
before triangle-box rejection; do not relabel407195 as precise intersections.
Only15741/407195 (~3.87%) reach precise intersection. Counts are NOT attributed
milliseconds or register-pressure evidence; profile staged candidates next.

Control and instrumented ALL6complete HDR/GBuffer texture SHA256 fingerprints
match exactly, also matching the preceding restored control. Both internal
original/projected comparisons exact. Retain1655queue/overflow0,664complete
materials and childcounts319/2172/817/2; browsererrors0/image inspected.
This establishes noninterference for this fixed accepted generation, not live
storm, full optical quality, final display/postoptics, native/M4/VR or10ms.

Control build6dc1cdb253/character5f38cdfb79; final diagnostics buildb6ced5c2a2/
character61d3618ded. Between builds only manual profile's stricter configured-
limit validation and tests changed, not graphics algorithms. Build/assemblyPASS.
Final selected component134PASS including Naga. Existing terrain ESM warnings
remain. Cursor implemented the two scoped helper/test files; coordinator reviewed,
integrated, added full-parent-source hash/flag tests and performed runtime checks.
Raw displayed JSON: `docs/water-work-evidence/work-{control,instrumented}-{queue,hashes}.json`.

## Integration And Next Step

Shared component is checkpointed separately. The primary's THREE focused browser
host changes are retained as `docs/water-traversal-stats-host.patch`, reverse-
checked against actual tested primary files. This patch is NOT proof it applies
to the older clean public host; no bulk app.js/webgpu.js overlay or playable
game snapshot/public deployment is implied.

Clean selected component export134tests=115PASS/0FAIL/19explicit Naga-unavailable
SKIP; primary134PASS includes Naga. Selected16paths over1fa74cb5; all staged
blobs verified against tested files. Import/test closure does not imply clean
game/native runtime acceptance. Host patch reverse-check passes on primary.

Next bounded architectural experiment: separate box traversal from rare precise
candidate intersection, then nearest resolution, preserving held geometry and
per-query lineage. Queue overflow MUST retain an exact original-query fallback,
not create missing material/UNKNOWN regressions. Retain original generic strict
UNKNOWN/tie/budget semantics and all lease/fence gates. First inspect eight-storage-
binding limits and stage authentication; do not attach an oversized new queue to
the current saturated binding layout. No staged traversal is implemented yet.
