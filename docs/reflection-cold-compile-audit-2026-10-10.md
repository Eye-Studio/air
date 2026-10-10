# Reflection Cold Compile Audit (2026-10-10)

## Current Scoped Implementation Candidate

Coordinator implemented stage-scoped helper selection for specular/glossy only.
Shared glass-builder utility masks nested block/line comments while retaining
offsets, parses function-only helper pools, rejects duplicates/global collisions
and unknown local calls (including unused helpers). Roots are staged entry and
known pool calls in retained shared prefix; preserve original declaration order
and exact selected bodies. Explicit builtin subset is intentionally fail-closed;
new unsupported helper calls need a reviewed dependency contract, not bypass.
Only staged apply wrapper and unused applyProEffectsReflect caller are removed;
any retained calls to removed functions reject generation. Original monolithic
source/common algorithms, records/globals/dispatches and glass outputs retained.

Independent Codex Maxwell01a124ff-0f59-73c0-8086-0dfae2302b15 found two real
candidate defects before browser: retained applyProEffectsReflect caller and
non-nesting extraction in functionRange. Both repaired with regressions; final
review pending. Tests/reflection-stage-helper-scope.test.mjs pins eight hashes
from independent00765492 generators projected by only allowed function removals;
no Git dependency in tests. Full release862PASS, focused19PASS before final
comment repair; assembly check is not GPU validation. Candidate only, not main.
Sizes specular171311-173188 versus177485-178257chars; glossy171827-175390
versus181125-182334chars. Source savings are NOT speedups or runtime acceptance.
Final Codex bounded review no remaining findings/12focusedPASS; agent CLOSED.
Actual clean26 full local normal Lake reached ALL groups READY09:02:06Z,
errors[], same IAB18/app970d4145a6/characterc320362b97. FOV55/mono/third-person,
Pro/reflections/analytic shadows/DOFoff,1280x720output/640x360internal,Jolt
terrain active/waits0. Front outward opaque suit/black visor; water noisy/banded.
Rolling120 GPU11.67/p9512.06ms,CPU9.30/p9510.32,packet4.30/p954.90,
present12.60/p9513.90ms. Different random layout/date/workload from public361,
so not causal A/B/M4/100Hz or actual reflected visor transport acceptance.
Host compile walls specularPrepare171/Expand9159/Lighting70778/Compose228ms;
glossyExpand40089/Lighting69223/Compose292ms. Prior public specularLighting
76665/glossyExpand40642/glossyLighting76610ms are separate runs; unchanged
glassLighting varied71723->86724ms. No reproducible speedup claim. The scoped
helper hypothesis does NOT resolve minute-scale cold compilation. Evidence main
.air-agents/evidence/cpu-refit-fused-20261010/helper-scope-26-lake-front-full.png/
txt and helper-scope-26-compile-logs.json. Candidate stays isolated: main builders
differ, and performance benefit/independent GPU equivalence remain unaccepted.
NEXT dominant lighting/transport, not repeated helper-size-only experiments.

## Source Findings

Read-only Cursor reflection-compile-audit-20261010-v1-26a2b2cc completed
100.712s/exit0 with no edits or GPU execution. The specular/glossy builders
append shaderPrefix, prepareFn and all helpers to every staged entry source,
including unreachable applyReflection wrappers. Actual public361 startup
observed specularLighting76665ms/glossyExpand40642ms/glossyLighting76610ms.
These are host pipeline-creation wall times, not steady GPU dispatch timings.
Dead helper removal improving these times remains a hypothesis; the compiler
may already eliminate unreachable declarations. Do not reduce physical quality.

## Partial Candidate Review

Cursor reflection-stage-helper-scope-20261010-v1-dff135c9 timed out after
181.147s/exit1. Only glass builder changed in isolated main-WIP snapshot;
no final report or tests, no production integration, no automatic retry.
Utility selects a declared-helper call closure, but does not validate unknown
calls: coordinator VM probe known()->missingHelper() retains missingHelper
without rejection. That probe demonstrates absent dependency validation, not
a production shader compile failure. No stages actually invoke the utility.
Do not treat it as implemented pruning or cold-compile/performance evidence.

## Required Gates

Future implementation must distinguish legitimate shared-prefix/builtin calls
from unresolved helpers and preserve complete WGSL comment/token semantics.
Keep common source, exact function bodies, global bindings/types, record ABI,
dispatch order and shared native/web generation. Run generated-source tests,
actual compilation for all stages and independent GPU output equivalence.
Compare same-device cold wall times, image/console and warmed GPU timings;
source size, Naga or host tests alone do not close performance/visual gates.
