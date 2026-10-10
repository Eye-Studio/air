# Reflection Cold Compile Audit (2026-10-10)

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
