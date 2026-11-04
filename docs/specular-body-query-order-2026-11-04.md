# Body Query Scheduling: Predeclared Gate

Material delta: only move the unconditional read-only body intersection before
local Hit accumulation inside traceOpaqueSceneResult, in captured Expand WGSL.
Keep its original later application, strict ties, full root endpoints and raw
bodyDistance return. No clipping, omission, cache, ray/step/quality change,
workgroup change, extra pass or field-loading rewrite. This is not the closed
nearest-local endpoint clipping, per-root scalar cache, fission or8x4trial.

Independent source audit found immutable dispatch inputs and function-local
mutation only. Hypothesis: reduce live local Hit fields during the expensive
body query. Counter-risk: extends GravityBodyHit through local traversal;
compiler scheduling may eliminate or reverse any benefit. Static Vulkan96
registers motivates investigation, not proof of dynamic register pressure.

## Fixed Before Run

Same captured active-ground frame217, exact same browser owner/device/resources,
GPU-resident canonical restore, original grouped pass/tile order. Only Expand
pipeline differs. Two initial exact reference outputs; candidate compilation;
two excluded warmup blocks and16alternating AB/BAblocks with4samples per arm,
64measured intervals each. Every144warmup/measured full F16 output must be
bit-exact against the capture, positive GPU timestamp and no GPU errors.
Type7 conventional median must improve at least5% and p95 must not increase.
No parameter tuning after failure. Used-input mutation and restored exact
outputs remain required. Component success is not whole-game FPS acceptance;
production integration/ordinary scene/platform gates are separate.

Coordinator owns QA integration/runtime; one bounded Codex worker owns only
the pure source transform and its CPU tests. No paid Cursor retry or claim.

Independent review notes that the existing UI's acceptedComponent field is only
the statistical cost subgate: it does not enforce prior/post negative controls.
Overall acceptance therefore requires retained separate initial-reference,
mutation-detection and restored-output evidence, not that field alone.

## Actual Outcome: Closed / Cost Rejected

Existing Chrome4/tab1570324723 +HTTPS16564, private
`/tests/specular-body-order-20261104-v1/tests/specular-browser-replay.html?real=1`.
Original pipelines ready52.6/20.2/27.9/56.3/2.3ms; new Expand5556.8ms. Different
cache conditions, NOT compilation speedup. Initial two references bit-exact,
then ALL144warmup/measured full outputs exact (253723392half-word comparisons).
64measured intervals each: reference median28.147712/p9535.1830016ms; candidate
28.311552/50.6494976ms. Gain-0.5821%, both fixed cost conditions fail.
CLOSED/COST_REJECT. No scheduling/tBody/material/inline rescue or unchanged
retry. Variable intervals do not prove a permanent regression or driver cause.

GPU-only litColor mutation detects3words/maxabs0.583984375; two restored normal
outputs exact again, nonfinite0. Actual console errors empty. Close replay
visibly finished; device/resources retired. Private staged copy removed only
after SHA verification; original Downloads217 retained. Production WGSL, graph,
settings and public runtime unchanged. No FPS improvement or deploy claim.

Raw128durations with block/sample ownership and source/capture hashes:
`docs/evidence/specular-body-query-order-20261104.json`. Node recomputation
matches all UI statistics exactly. Source transform is diagnostic-only
`rhi/specular-body-query-order.mjs`, complete reviewed function pin, ambiguous/
foreign/drift/already-transformed rejection. Focused19PASS including real frame
capture; full3279tests/3224PASS/55skip/0fail59349.0557ms. No Cargo generation
ran concurrently. One Codex worker performed scoped audit/transform/tests and
independent hookup review; no paid Cursor retry. Goal remains incomplete.
