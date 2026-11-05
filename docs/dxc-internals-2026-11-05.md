# DXC Internal Attribution And Terminal-Inline Screen

Continuation PROGRESS: exact source/argument export, nested native API evidence,
actual standalone compiler pass trace, and one new source-bound candidate trial.
The broad Earth/FPS/platform goal is NOT achieved. No game/runtime deployment.

## Source And Invariants

`native/vendor/wgpu-hal/src/dx12/shader_compilation.rs` adds cfg-gated scopes
around the existing IDxcCompiler3::Compile and IDxcValidator::Validate calls.
Existing feature `dx12-compile-timing` remains DEFAULT OFF; exact process-local
`AIR_DX12_COMPILE_PHASES=specularSolarLighting` selection remains mandatory.
No compiler flag, source, cache, validation or dispatch policy is changed by
instrumentation. API-ready events are HRESULT observations, not image validity.

Optional `AIR_DX12_HLSL_DIRECTORY` exports exact emitted HLSL and actual argument
vector through `air_compile_artifacts.rs`. Replay admission binds the absolute
directory to its exclusively created diagnostic directory BEFORE GPU creation.
Both fixed files use create_new; helper failures can leave partial evidence and
never delete/overwrite it. Unselected/no-directory work does not allocate the
argument vector or access the filesystem. Source4MiB/64arguments/4096bytes each.

`tools/profile-dxc-hlsl.ps1` preserves native arguments and adds ONLY timing and
output flags. PowerShell7 hidden child, safe ArgumentList, concurrent stdout/
stderr drains, owned-child kill/reap on drain failure, exclusive output directory.
ValidateOnly starts no process and creates no output. Output files are bounded
and SHA-bound; checks after generation are not hard disk-usage quotas. Normal
run and preflight tested; disk-failure injection is NOT covered.

## Actual Attribution

Same captured frame217, RTX3060Ti, SDK10.0.26100.0 DXC, native DEBUG|VALIDATION.
OFF0events/ON10ordered events; four restored full outputs and all records match
prior native hash17322b46cfd944e2ccf5767654b6c47e91bece3d535fc75f2301628826f61dbc.
Old browser reference still differs430halfwords/exit1; no tolerance change.

| Nested ON Scope | Milliseconds |
| --- | ---: |
| HLSL lowering | 12.1717 |
| Compile COM API | 12476.6974 |
| Explicit validator COM API | 145.7780 |
| Compiler wrapper | 12625.2851 |
| Driver pipeline-state API | 101.8361 |
| Enclosing Solar stage | 12809.5534 |

Exact HLSL138102bytes, SHA256
85a93170c6a3d9c1e1c93b904b1441463948e9c2d0da73804a0cd5fcbebf2378.
Actual argv: specularSolarLighting -E specularMain -T cs_6_7 -HV 2018
-no-warnings -Ges -Vd -Zi -Od. Native still runs its explicit validator; the
standalone CLI preserves -Vd and does not repeat that separate COM validation.

Standalone profile wall13176.3346ms, real trace Compile12408.812ms, pass report
total10860.5ms: always-inline5659.9ms/52.1%, vector elimination2084ms/19.2%.
Individual function/pass trace scopes overlap: NEVER sum them as exclusive time.
DXIL6319696bytes/ASM42350638bytes include debug information, not instruction or
occupancy counts. Large artifacts stay local, raw trace/report/source are tracked.
Final reviewed script also ran successfully on the extracted tracked fixture
(13111.8842ms); that was reproduction, not a claimed speedup.

Reproduce WITHOUT the433MB capture using `tools/extract-dxc-hlsl.mjs` on
`docs/evidence/dxc-internals-20261105-input.json`, then run the profiler with an
explicit existing SDK dxc.exe and NEW absolute output directory. Analyze with
`tools/analyze-dxc-internals.mjs` and `tools/summarize-dxc-time-trace.mjs`.
Tracked `dxc-llvm-20261105-input.json` preserves the raw profile/trace/pass report;
`dxc-internals-20261105-profile-summary.json` records its verified summary.
This is Naga/debug/native attribution, NOT Chrome Tint/release/cold evidence.

## New Structural Candidate: Initial Screen Failed

`tools/candidates/solar-terminal-inline.mjs` is TOOLS ONLY. Exact terminal call
body is moved into specularMain, five value returns become output stores/void
returns, and two verified pure sky forwarding calls bypass their wrapper. Same
leaf snapshot, math, branches, resources, workgroup and order. Reachability
selector removes dead functions. No false-branch specialization or cache change.
This materially differs from closed dry-Solar constant-specialization trials.

`probe-solar-source PLAN NEW_DIRECTORY` in native replay changes ONLY Solar.
The plan's original must equal captured code; Naga validates the candidate;
all record semantics/stride plus recursively resolved resource/entry contracts
must match. Pending array/workgroup overrides are rejected. Worker review found
and fixed shallow type-handle comparison, omitted builtin IO and workgroup
override admission. Valid nested-resource and builtin mutation tests retained.

Before execution: initial screen required >=20% enclosing compile reduction and
exact whole-output/checkpoint equality; passing would require further controlled
compilation/runtime/size/browser gates, not immediate promotion.

| Same New Replay Binary | Baseline | Terminal Inline |
| --- | ---: | ---: |
| DXC Compile API ms | 11871.5049 | 7362.5579 |
| Driver PSO API ms | 101.6217 | 12490.7468 |
| Enclosing Solar ms | 12198.6280 | 20072.2063 |

Two restored outputs/arm and all checkpoint words equal prior17322b46... exactly.
Initial total-cost screen FAILS: +64.54% enclosing time, despite less DXC work.
Baseline previously cached/candidate new; NOT controlled cold/warm evidence or
proof of intrinsically worse driver cost. Do not cherry-pick the DXC reduction,
repeat warm trials as cold evidence, or integrate this unaccepted candidate.
No FPS/runtime-cost acceptance. Tool/source/raw plan/logs/reports/analysis retained
under `docs/evidence/solar-terminal-inline-20261105-*`; mismatches lists omitted
from compact copies, summaries/complete selected words preserved.

Worker Copernicus owned artifact helper then transform/tests and read-only
review; coordinator owns native integration, analyzer, actual GPU runs and gates.
Cursor breaker persists: no paid retry. Focused47Node and52feature Rust PASS.
Final ordinary/default and broad suite results belong in the current handoff.
Browser remained menu; original native window, HTTPS server, capture, security
settings, Microsoft submission and pending Nsight approval were untouched.
