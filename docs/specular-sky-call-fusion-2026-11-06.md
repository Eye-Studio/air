# Shared Sky Call Site Probe

## Predeclared Scope And Gates

Source inspection of wrapped retained217 Solar finds two static getSkyColor
call sites inside specularSolarLight, selected by mutually exclusive water/dry
sky conditions. This candidate consolidates those sites without adding passes,
loops, approximations, cache records or changing the actual per-leaf sky query.
It is distinct from the rejected visibility/sky pass splitting and glass loop
folding experiments. Existing five-stage ABI/layout/source snapshot stays intact.

Before candidate measurement: require exact old native output on both Vulkan
and DX12; branch/call-order and unchanged floating-expression evidence; at least
20% improvement in observed DXC Solar bytecode-compilation interval against BOTH
same-EXE before/after controls; no more than5% warmed Vulkan component median
regression against either control. This is a compilation-targeted probe, not the
prior requirement for5% faster GPU traversal. Any failure means no promotion or
variant sweep. Source shrink alone and two cold-ish draw times cannot pass.

DXC intervals include the existing validator wrapper. Driver-cache status is
not controlled, so do not interpret GPU PSO timing as a cold-start comparison.
Current replay mode/build flags must be retained/reported; this is not an
ordinary Chrome/Dawn pipeline or universal one-second compiler acceptance.

## Executed Component Gates

Candidatecapture SHA3f8f7dcbf1c303aa2b64180b73f254762620a76d5a0e668b8f826e621e7b7c5e,
baselineb2237574..., sameEXE78eb2669.../buildmode DEBUGtrue VALIDATIONtrue.
Actual5Naga modules PASS; DX12 A/B/A2draws each retain e3aa.../323browserdiff/
0nonfinite. Solar DXC intervals12241.240/8898.629/12283.651ms:27.306..27.557%
improvement against BOTH controls, above predeclared20% compilation gate.

Vulkan A/B/A20draws/16reheats/first4excluded medians
16.972144/17.100560/16.953520ms:0.757..0.867%regression, below predeclared5%
nonregression limit. All60images retain6b.../460browserdiff/0nonfinite. Strict
childexit1 remains on both backends; no tolerance override or browserparity.
This is not a faster GPU traversal claim. Raw logs/gate summary:
`docs/evidence/specular-sky-call-fusion-20261106/`.

Shared implementation now derives the exact audited Solar function in
ray-lighting-stage-builder.js ONLY for Specular; canonical unsplit/local/Direct/
Glass functions remain unchanged. No new pass/binding/ABI/default/scene change.
The branch harness executes157464water/dry/status/NaN/Inf configurations, with
identical selected field loads, mock call arguments/order and f32 products.
Actual production default/wet/dry function equals measured candidate bytewise;
six water/cloud core variants also assert canonical derivation/one sky call.
These controls do not claim full wet/cloud GPU scene equivalence.

Web build PASS151.9s; native offline check/generated Naga PASS12.49s. Initial
fullsuite3446/3362pass/45fail/39skip exposed older QA source pins plus release
fixture blockers. Source-before/after control proves Prepare/Expand/local/
Compose byte-identical; current Expand717fd58e... already mismatches the old
experimental3d1e4e... pin before this change. Historical probe failures must not
be repaired by silently accepting new hashes. Release-specific fixture repairs
and clean release tests remain pending; do not claim fullsuite green.

Release fixture repairs preserve the original parent whole-module hashes by
reversing ONLY audited wrap+fusion, and restore the historical unsplit leaf only
for the closed visibility experiment. No new source pins are silently accepted.
Focused42tests:38PASS/0FAIL/4optionalNaga skips; actual current5module Naga and
nativegenerated validation are separate executed evidence. Full branch suite is
NOT green because historical Expand probes remain stale after accepted wrap.

One additional bounded optimized-mode candidate run completed with DEBUGfalse/
VALIDATIONtrue and retained that mode's accb9e55... image/346browserdiff/0nonfinite.
Thus the source fusion does not add the compiler-mode drift seen previously.
Solar DXC14825.423ms/PSO11401.658ms is an observation, not a paired optimized
mode speed ratio. No promotion of optimized-mode defaults or new precision flags.

Full original goal remains ACTIVE; publication and ordinary browser startup/
image/FPS acceptance are not yet established. No Browser Use available; no prior
URL safety stop bypass or extra windows/clock/driver/cache/security changes.
