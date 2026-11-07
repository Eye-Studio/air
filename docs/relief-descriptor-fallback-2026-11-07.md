# Descriptor-Dominated Solar Fallback

## Predeclared Experiment

QA-only source simplification on qualified regional Expand capture9a623739...
Solar source is f811fd5d..., trace48e49a30..., rootcb6c7518..., header815060b5....
Header returns true only for v3/integral w,h>=2 and raw descriptor>=16+w*h>=20.
The root checks globalReliefEnabled/header BEFORE either trace call. In this
specialized trace, localDescriptor=d has no later assignment. Consequently its
descriptor-zero fallback cannot execute in an admitted root invocation.

The sole globalReliefField caller is that fallback; unwrapping the always-true
descriptor branch and pruning its dead closure may reduce static compiler work.
This is NOT the closed parent-branch join, per-position scalar cache, root
context, global exit or domain-skip method. No arithmetic/field/query/budget/
precision changes. Generic/v4 and four other stages remain untouched.

Readonly WGSL alone is not enough for arbitrary hosts. The EXACT capture binds
one input storage resource at0:18 read-only in all five layouts, with no output
alias; replay restores the independent allocation before ordered dispatches.
Full capture/source SHA guards restrict this experiment to that immutable owner.
No general mutable-source claim or production admission is made.

Predeclared gate: at least20% shorter Dawn0.6.2 D3D12 Solar pipeline creation
versus BOTH surrounding same-package/flags source controls. No cache clearing,
driver/security/counter changes or compiler flag sweep. If that gate fails,
close without unnecessary native/performance matrices. If it passes, require
exact native image identity on Vulkan/DX12 and no more than5% warmed full
component median regression versus BOTH Vulkan controls (20draws/16reheats,
first4excluded), before considering shared integration. This is not a browser
cold-start/FPS promise; ordinary runtime acceptance remains separate.

## Source Checks

tools/relief-descriptor-fallback-capture.mjs requires the exact source, header,
root and trace; only Solar code changes. The existing module selector removes
unreachable functions. Tests execute the literal scalar header in a scoped JS
model, cover64 admitted header shapes plus zero/negative/NaN/Inf/fractional/
out-of-range descriptor, short allocations, invalid dimensions/version/links.
They also check both guarded trace calls, sole fallback field call, exact
surviving function bodies, rejected source mutations, payload/metadata identity
and actual Naga. The JS header model is not general WGSL emulation.

```text
node --test tests/relief-descriptor-fallback.test.mjs
node tools/relief-descriptor-fallback-capture.mjs .air-agents/relief-regional-expand-20261107.airspc FRESH.airspc
```

No ordinary change/deployment or compile/cost acceptance from source tests.
Full original engine/game/platform goal remains active.

## Terminal Result: Compile Gate Rejected

Candidate capture01fa63bc960f95c8886d376109a162e505c9837120997bf2215179327f335638,
Solar235d6be85c800fb8862d83c61ecd96c9901a698ff595f145ad646d2954fbc374.
Source92626->86310bytes,130->125functions; removed only otherwise-unused
globalReliefPointSampleAt/PointSample/PointTraceDistance/PointLocalTrace/Field.
Surviving function bodies remain exact except the unwrapped trace branch.

Actual official Dawn0.6.2 D3D12, RTX3060Ti driver32.0.16.2114, unchanged flags:
reference pipeline27470.6755ms; candidate32730.6364ms, ratio1.191475.
Owned children13416/34576 exit0, total28.034/43.511s, no validation/cleanup errors.
Both hidden hard6GiB Jobs/120s wall/4GiB free-memory floor/256MiB output guard;
Node binary58e74bf0... pinned, no clock/security/counter/cache-policy changes.
No image/FPS execution in this compile-only gate. Cache/ambient conditions are
not controlled well enough to claim a causal slowdown, but the fixed required
20% gain against BOTH controls already fails its first control. No unnecessary
after-control, native image/cost matrix, ordinary activation or deployment.

Six focused tests PASS/0skip, including literal header/root-prefix controls,
call inventory, readonly input ownership, Naga and retained compiler/owner logs.
Evidence: docs/evidence/relief-descriptor-fallback-20261107/ with raw-byte manifest.
Close this exact descriptor-elision candidate without spelling/flag/branch
sweeps. Workgroup-uniform header preflight is distinct from the closed private
invocation cache, but entry/barrier/ownership feasibility is NOT qualified:
source search alone does not justify its implementation or GPU launch.
Public runtime remains d97584d12; the whole goal remains incomplete.

Source-scope correction: the f811 Solar tested here predates the already
published single-Sky-call fusion. Current Solar is7955dc48..., qualified in
docs/current-specular-source-2026-11-07.md. This rejection is historical-source
evidence, not a measurement or disproof of current-source compiler performance.
