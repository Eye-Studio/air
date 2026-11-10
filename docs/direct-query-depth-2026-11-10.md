# Mode-Bounded Direct Query Dispatch

## Implementation

`shaders/webgpu/ray-direct-query-composer.js` exposes immutable
`getQueryDispatchRules(manifest)` and `resolveQueryDispatchDepths(rules,mode)`.
They describe the existing canonical sample bounds, not another shadow method.
All WGSL files, pipeline identities, record layouts and stage order are unchanged.

| Uploaded F32 Mode | Headlamp | Line | Sun |
| --- | ---: | ---: | ---: |
| < .5 | 1 | 1 | 1 |
| .5 through 1.5 | 4 | 1 | 10 |
| > 1.5 and < 2.5 | 4 | 3 | 10 |
| Exactly 2.5 | 1 | 3 | 1 |
| > 2.5 | 1 | 5 | 1 |

The distinction at exactly2.5 is required: line producer uses `>2.5`, whereas
headlamp and Sun use `<2.5` for sampled mode. JS mode is rounded to F32 first;
invalid/nonfinite/overflowing mode retains the full static schedule. Unknown
graph types retain static scheduling. Changed clear catalogs/schedules reject.

`rhi/webgpu.js` forwards uploaded `uniformData[14]`, not a mutable UI setting.
`webgpu-frame-targets.js` forwards this scalar only to Direct. The pipeline
controller captures the matching graph's immutable policy in its cached owner;
cloud/default plans have no resolver. No default capability is enabled.

`rhi/webgpu-glass-transport.js` accepts optional per-occurrence `dispatchDepths`
or a creation-time resolver. Effective depths must be integers1..catalog maximum,
with one entry per stage including repeated IDs. No stage can be skipped or
increased. Validate and copy before snapshot allocations/callbacks; use effective
depths for both direct dispatch and prepared-indirect bank eligibility. Missing
banks fall back to direct, never dispatch using an incompatible argument bank.
Unspecified options preserve the old schedule. Scratch/tile uniforms unchanged.

Native isolated clear exports include `queryDispatchRules` from the SAME JS
function. Stock exports stay byte-identical. This prepares a shared scheduling
contract; it does NOT mean the ordinary native window currently consumes this
opt-in graph or the new depth metadata. Native execution/Metal acceptance open.

## Actual GPU Evidence

Full-owner child34852/session83778 exited0 in26.065s, RTX3060Ti/D3D12. Seven modes
`0,.5,1.5,2,2.5,3,-1`, two interleaved banks/four timed samples:56full outputs.
Both banks use identical18WGSL modules; the only change is launch depth. Primary
packets and known four modes match the retained canonical archive; additional
three boundary modes match the unchanged full-depth bank exactly. House/floor/
sky/headlamp witnesses stay live. Every actual dispatch's XYZ is recorded and
verified, not inferred solely from the requested policy.

On the320x192 two-tile fixture, full depth launches3,747,840invocations per view.
Hard/analytic policy launches1,904,640 (49.18% fewer), sampled3,563,520 (4.92% fewer).
These are launched invocations, not active rays, instructions or measured FPS.
The same19stages/tile and464B scratch remain; no ambient/emission is omitted.

Line child2660 exited0 in9.367s. Real local reference shader vs unchanged clear
query kernels across25cases:19exact RGB-F32 positives and6negative controls.
Includes1.5/2.5 and nearby mode boundaries, head-only, line-only, no-light, all8
lines, body and character BVH blockers. Raw body/additional-light witnesses204
channels each. Full-frame line-emitter performance was NOT measured.

Archive `docs/evidence/direct-query-depth-20261110/qualification.zip`,15,393,275B,
SHA256 `01c6bc65db5b619ac18ec9060da443ff54dccb27612199e2134792fcbe47c275`.
`tools/pack-query-depth-evidence.mjs` reconstructs dispatch counts, modes,
timestamps, outputs and line witnesses; replays the captured policy source.
Current-source tests compare every executed full graph/local kernel, and reject
forged command depths or line colors despite claimed report success.

## Performance Limits And Next Work

The A/B baseline here is the PREVIOUS shared graph, not the faster original
five-stage canonical renderer. Four-mode arithmetic budgets pass relative to
that shared baseline, but this is NOT proof that the original cost rejection
is resolved. Chrome remains open under the user's explicit instruction; do not
derive isolated FPS or cold-cache ratios. Diagnostic stage timings split passes.
The QA resolver rebuilt its rules during CPU encode; ordinary controller caches
them per plan, so QA encode-time medians are not ordinary host CPU acceptance.

Do not deploy or enable all3query defaults from this evidence alone. Remaining
costs include unnecessary launches for absent emitters/sky pixels,464B record
traffic, stage overhead, slow primary/common-root compilation and other complete
frame passes. Next bound inactive emitter work using the actual uploaded F32
source state (never skip lighting's ambient/emission or emitter completion), or
introduce a bounded sparse query queue with actual image/cost acceptance.
The public/selected b522636f7 runtime remains unchanged.

Focused policy/owner/evidence17PASS, host/native/policy/owner24PASS including72
actual native candidate modules through Naga. Agent Laplace additionally ran36
owner regressions and implemented the independent evidence verifier; CLOSED.
Assembly/name validation PASS. Whole-root/native results are recorded in the
agent handoff after their serial completion, not implied by these focused gates.

Final root suite:6395tests/6357PASS/38skipped/0fail in324.923s (session10620,
`.air-agents/query-depth-full-tests-20261110.log`, terminal exit0). Afterwards,
serial offline gl-native check PASS15.76s/58existing warnings (session78599,
`.air-agents/query-depth-native-check-20261110.log`, exit0). Default generated
native WGSL checked; not native execution of the opt-in graph. No owned GPU,
Node suite or worker remains live. No root production build overwrote selected
LAN dist, and no production deployment was issued.
