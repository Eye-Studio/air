# Indexed Glossy Expansion Candidate

## Change And Invariants

Selected `ray-glossy-transport-builder.js` and the tested native candidate derive
`glossyStageExpandStored(recordIndex)` from the unchanged value helper. Drop
only the input container copy and return, replace bare `pixel` tokens by
indexed storage accesses. Preserve sample order, hash/disk directions, center
hit distance, emissive flag, blur/ray counts, weights and water expansion.
Inactive sample tails and prepare-owned fields remain untouched. No new pass,
binding, stride, quality toggle or optical approximation was introduced.

Selected helper closure includes the writer only where reachable; primary
includes it only in writable expansion (never in read-only compose). The
selected helper-scope test reverses this exact delta before checking its old
independent projection hashes; hashes were NOT repinned. Additional test
checks the actual entry's guard and exact production/experimental writer match.

`tools/glossy-indexed-expand-candidate.mjs` retains an isolated transformation
of an OLD captured value-based module. It refuses already transformed input.
It is not a second production mode. New production capture is byte-identical
to the isolated experiment: SHA256
09f1d27a7e6a8b89a9fa98463ea957c8fdf25ad01e3ec78f70e9b12a74a250f3.
Original selected module SHA256:
dee4f978e11ccfe8c50fc9517658d733249a87240a4dce867c7ce9ad6def88e8.

## Evidence

Actual RTX3060Ti Vulkan617.42: original pipeline did not finish before60s
watchdog. Indexed module56.488ms, real production-layout pipeline20317.936ms,
exit0. This improves the observed compile bound, but20s still FAILS the user's
seconds-scale startup target. Persistent driver cache state was not controlled.

Primary-only controlled policy fixture:144 actual Vulkan cases pass with
original value and independent CPU color oracles and NaN sample poison.
Missing center store negative genuinely fails case4 withNaN vs0.5196558.
This is controlled opaque-interface geometry, not selected real water geometry
or complete record/tail readback. Primary diagnostic fixture sources and native
app remain uncommitted WIP, excluded from the scoped shared-source publication.
Local tools/glossy-indexed-expand-fixture.mjs depends on those primary tools;
do not advertise it as reproducible from the isolated feature branch alone.

The first run caught a CPU-oracle error: quality exactly0.5 was treated enabled
by `<0.5`, unlike production's strict `>0.5`. Fixed to `!(quality>0.5)` with an
independent boundary test. No production threshold or numeric tolerance changed.
Scalar case loads replace the fixture's2048B aggregate load, scoped only to
seed/reference functions, not global identifier rewriting.

Cursor read-only review02928ad5 completed exit0/one final report/no changes or
scope violations. Verified primary snapshot hashes for the original experiment;
agreed current-body observable equivalence, called out GPU/poison gaps and a
weak whole-source guard assertion. Coordinator scoped that assertion to main,
ran GPU positives/negative and retained remaining limits above. This was not
an independent review of full browser/native scene acceptance.

Selected1125testsPASS/1skip/0fail; webbuildPASS app.d55d5fa779.js (dirty source,
not feature commit provenance). All21 captured Pro modules NagaPASS. Exact
reverse candidate tests pass on both primary and selected root. Default-Jolt
debug app built14.82s; graphics-only probe builds are NOT physics parity proof.

Actual native hidden Orbit1280x720/render640x360,120warmup/120measured,
blocking timestamp readback: passed existing smoke gates. WholeGPU36.082688ms
versus prior32.337920ms; Glossy3.398656 versus4.419584ms; Glass27.128832 versus
22.610944ms. Thus no whole-frame performance win accepted from this comparison.
Direct records and decoded/display PNG files are byte-identical; scene/post
HDR each differ by one half-word, raw distance1. No general tolerance widening.
Candidate EXE657E17A9F2FB411087C88650FDA5FE686EA6D5648FEE62590BE1343C8ECA58BE,
saved as `.air-agents/gl-native-glossy-indexed-20261016.exe`.

Repeat candidate smoke also passed120samples: wholeGPU36.731904ms,
Glossy3.452928ms, Glass27.552768ms. Direct records remain exact. Against first
candidate run, scene HDR3470halfwords differ(maxraw2), post3947(maxraw173), PNG
differs. No tolerance or determinism/causal acceptance inferred. For matched
A2 comparison, ONLY this turn's primary builder edits were temporarily reverted
to the value implementation; selected remains candidate. Default-Jolt baseline
rebuilt14.71s. That baseline EXE is not the saved candidate EXE.
Baseline A2 then completed exit0/passedtrue120samples: wholeGPU37.443584ms,
Glossy3.555328ms, Glass28.465152ms. Direct records match candidate repeat; PNG
differs. Under current conditions baseline is also slower than historical32ms;
the small A2/B difference does not establish a robust whole-frame improvement.
Primary indexed source restored after comparison; final default-Jolt candidate
rebuild passed14.47s, SHA256
2FC8272C743259464CD2D6578CD21DD559EFC719E597894D9506A49D4FE38E3A.
That final rebuilt binary was not rerun; measured candidate runs used the saved
657E executable. Primary22affectedJS tests pass. No public/native parity
acceptance follows from A2.

Evidence: `.air-agents/glossy-indexed-expand-candidate-20261016/`,
`glossy-indexed-production-20261016/`, `glossy-indexed-expand-fixture-*20261016*`,
`orbit-glossy-indexed-expand-20261016/`, and selected tests/build logs prefixed
`glossy-indexed-selected-`. No website deploy, browser full-scene, DX12, M4 or
normal-gameplay FPS acceptance. Candidate must not ship publicly on compile
success alone. Next repeat matched timing and split per-sample work only with
dependency/ownership proof; do not disable water or reflections to pass.
