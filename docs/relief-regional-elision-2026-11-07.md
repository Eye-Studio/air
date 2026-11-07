# Regional Coarse Elision: Qualified Expand Candidate

## Source And Scope

Canonical `globalReliefPrimaryHeight` eagerly samples four global/coarse texels
before checking regional fine weight. At computed weight exactly1, the coarse
value cannot affect a finite normal fine result. This is distinct from already
published point-parent elision, which targets the separate point-grid blend.

`tools/relief-regional-elision-capture.mjs` pins original regional function text
and complete post-wrap capture `b2237574...`. Missing/zero/transition weights,
pole/seam coarse sampling, all fine index/interpolation expressions, source
bytes, resources, query scheduling, root budgets and tolerances remain intact.
NaN weight follows the original complement of `weight<=0`, not `weight>0`.
Fine zero/subnormal values retain the original mix, preserving signed-zero
behavior in the finite F32 operation model. Finite immutable source data is an
explicit precondition; this is not arbitrary NaN/Inf input equivalence or a
portable compiler/FTZ certificate.

## Compiler Failure And Repair

The first QA form lazily calls coarse from three mutually exclusive branches.
It has three STATIC call sites, not three dynamic evaluations per invocation.
Capture `ba686df6035dc875b7f308a92029d99a5b3c41433b3bd877f6eafdc361930937`
terminated child24532 with0x80000003 after73.962s, no images/stderr. Windows
Application Error1000 identifies `nvgpucomp64.dll` version32.0.16.2114 and the
same PID0x5fd4. Last completed pipeline was Expand4.715s; no later stage
completion was logged. No causal inlining/NVVM/OOM attribution follows.

The `--single-call` form has ONE shared coarse fallback join. Its control flow
retains the same decisions and avoids the new static duplication. Capture
`a2965d19a8309c9a08e8774a1ca672cfadcda3d076280d163933231274ce1afd`
completed child8748 in96.058s. Expand2.278s, Lighting20.744s, Solar64.850s
observed cold compilation. This fixes neither general cold startup nor a proven
driver defect. The failed form is retained for reproduction, not retried.

## Actual Cost Qualification

Same RTX3060Ti/EXE `1fbfebb7...`, 788x559, original five-stage/twelve-tile
grouped Specular graph, optimized shaders. Each A/B/A arm20 restored-input
draws,16 untimed reheats per draw, first4 excluded. Shared stats use upper median
and nearest-rank p95. These are COMPONENT GPU times, not whole-game FPS.

| Scope/backend | Before ms | Candidate ms | After ms | Gain Against Both |
| --- | ---: | ---: | ---: | ---: |
| All three stages/Vulkan |17.279584|16.464544|17.358048|4.72..5.15%, FAIL |
| Expand only/Vulkan |17.358048|16.121440|17.365440|7.12..7.16%, PASS |
| Expand only/DX12 |13.659136|12.772352|13.649920|6.43..6.49%, PASS |

All-stage Expand median improves7.159->5.866ms, while Solar regresses8.367->8.870.
Therefore do NOT apply this rewrite universally. The evidence-driven
`--single-call --expand-only` candidate preserves all other four module bytes,
including Solar. Capture SHA:
`9a623739d29811164eef11f66247ac9fedff2314606fd676170162bb5eecc5b4`.
The all-stage after arm is reused as the next experiment's before arm: same
settings/source and next serialized GPU workload; not duplicated evidence.
Reference drift: all-stage0.453%, ExpandVK0.0426%, ExpandDX0.0675%.

168 actual images were hash-checked across108 Vulkan/60 DX12 outputs. All retain
their own backend control hash: Vulkan `6b935978...`, DX12
`accb9e55e73e84eaa744d9e7aa1cf984086735c1d88472af2471f29e6ce6c65a`.
Current strict browser comparisons remain460 Vulkan/346 DX12 halfwords; all
children exit1, zero nonfinite. The346 DX12 baseline is observed in THIS replay;
do not relabel historical323 comparisons or waive any browser parity gate.

All jobs hidden/owned6GiB,120s wall/256MiB output/4GiB free-memory guards,
no cleanup failures or clock/security/counter-policy changes. No new terminals
or game windows were opened. Failed child was terminal before next GPU work.

## Verification And Next Integration

Twelve focused tests: exact function/payload reversal, scalar mocked-body
control/read order, F32 mix model, unchanged non-Expand modules, actual Naga for
both shapes/three modules, sanitized crash ownership,168 image/log identities,
10080 ordered tick spans and both fixed cost gates. Mocked vectors/control are
NOT general WGSL execution. Independent read-only review found no control bug.
Lossless logs/guards/event, two deduplicated native images and exact report:
`docs/evidence/relief-regional-elision-20261107/` with raw-byte hash manifest.

```text
node --test tests/relief-regional-elision.test.mjs tests/relief-regional-elision-evidence.test.mjs
node tools/relief-regional-elision-capture.mjs .air-agents/relief-wrap-217-20261106.airspc FRESH.airspc --single-call --expand-only
```

Next port ONLY the qualified single-call Expand rewrite into the shared
browser/native generator, with explicit graph/capability admission and baseline
disable control. Verify emitted source equals measured candidate, untouched
stages/ABI, historical test oracles, full web/native checks, then selective
publication and exact public bytes. No fresh margin/branch-placement sweep or
another domain-skip algorithm is justified. This commit is QA preparation,
NOT ordinary activation, deployment, browser/Metal performance or complete FPS
fix. Full original platform/geography/water/game goal remains ACTIVE.
