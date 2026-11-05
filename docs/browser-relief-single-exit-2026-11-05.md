# Browser Compiler Policy And Single-Exit Root Screen

## Exact Browser Source Boundary

Read-only host inspection observed Chrome browser PID12112 and its loaded
`chrome.dll` version156.0.8078.73 (not only the installed EXE version).
Chromium's matching DEPS pins Dawn
`0caf3649477f7c3ffbd4b1ca4764a81b469b1582`.
[Pinned DEPS](https://chromium.googlesource.com/chromium/src/+/156.0.8078.73/DEPS).

At that revision the usual D3D12 compute/DXC path explicitly selects O3 and row
major matrices; debug/skip-optimization toggles can add Od. DXC arguments also
disable `structurize-loop-exits-for-unroll`. This is source policy, NOT a captured
argument vector, exact effective toggles or attribution to that disabled pass.
The existing browser command line had no explicit Dawn/debug/skip-opt switches;
that does not rule out other feature/default toggle sources.
[Compute policy](https://dawn.googlesource.com/dawn/+/0caf3649477f7c3ffbd4b1ca4764a81b469b1582/src/dawn/native/d3d12/ComputePipelineD3D12.cpp),
[DXC argument mapping](https://dawn.googlesource.com/dawn/+/0caf3649477f7c3ffbd4b1ca4764a81b469b1582/src/dawn/native/d3d/ShaderUtils.cpp).

The native Naga/debug profile's Od/Zi and AlwaysInliner timings therefore do not
identify Chrome's optimization-pass bottleneck. No browser HLSL was obtained.
Independent source review found that the pinned Tint CLI defaults to DXC2021
and synthesizes its own binding/options; building it unmodified would not give
the browser's exact pipeline-specific HLSL. No toolchain installation or build
was started. Source capsule retains eight upstream files including both license
texts, URLs and individual SHA-256 values in
`docs/evidence/browser-dawn-policy-20261105.json.gz`.
Gzip SHA: `f0b14794dbc623ff95857ca2bc5f9ec7a4ecc661cd02ae0da7337e0302d12285`.

## New Candidate

`tools/candidates/relief-single-exit.mjs` changes ONLY the exact pinned captured
`intersectGlobalReliefDistance` function. Pre-loop guards and initial-hit return
remain. The march loop replaces retry-continue and three terminal returns with
an if/else chain and a result/done state; the for-condition prevents another
query after termination. Step count, query expressions, arithmetic, retry
iteration consumption and terminal priority stay textually/structurally intact.
No step/quality/interval bound changes, pass fission or material rescue.

This is a single-exit march LOOP, not a single-return function. Independent
history review found no exact prior implementation/closure; adjacent guard,
scheduling and pass-fission failures do not test this representation.

Full captured source/layout provenance is still the caller's responsibility:
stager pins frame217 before applying the transform. New explicit
`relief-single-exit` argument to `tools/stage-pipeline-cpu-qa.mjs` annotates the
candidate and reference source hashes; unknown modes reject before file access.
Reference remains default. The UI now says selected source rather than falsely
calling every candidate unchanged. The original measured PSS page remains
retained in its earlier source capsule; historical evidence was not rewritten.

## Actual NVIDIA Compilation: Not Promoted

Same existing Chrome3/tab1570325110 and HTTPS server, new exclusive v2 private
stage. The v1 stage was never run; its misleading static unchanged-source label
was corrected before compilation. No new tab/window/server or cache reset.

| Phase | Observed wall, ms |
| --- | ---: |
| Module validation | 22.800 |
| Pipeline creation | 39974.000 |

Pipeline completed successfully, device retired, validation/uncaptured/loss/
console errors empty. This did NOT achieve fast startup, so the candidate is
not promoted. Earlier unchanged-source30163.5ms is not a controlled cold/warm
comparison: do not claim a permanent regression or compute a speedup from it.
No repeated warm rescue, GPU dispatch, root/full-image equivalence, query-count
measurement, frame time or FPS acceptance was performed. Do not integrate it as
a performance fix or repeat the same candidate merely to seek a faster cache.

Raw report and screenshot are `relief-single-exit-compile-20261105.{json,png}`.
Report SHA: `bd9c28551592a4a8f22804f89f45c7446db658b58227a936e8a374d00e5d9970`.
`relief-single-exit-input-20261105.json.gz` retains exact reference/candidate
WGSL, staging fixture and all three capture-tool sources; gzip SHA:
`2b128b448c97d74ef8264c99d4d4caea1d43c7c8c8c091d49a6b674123615b7c`.
Independent reconstruction from original capture verifies candidate SHA
`267659f79d66329a5a4a60a88f69c6b83d0df18c0c4377889327d6de8967c924`, exact
bindings/entry, page hash, report success/error/retirement and fixture identity.

## Verification And Remaining Work

Naga PASS before browser compilation. Three focused tests cover source-range
invariance, rejected mode/source drift and all65536four-event control sequences.
The JavaScript models are NOT execution of WGSL f32 or a root correctness proof.
Independent reviewer found no semantic source defect and explicitly retained
that limitation. Full Node suite3536PASS55skip0fail/58.757s, terminal handle8510.
No ordinary application/native build was required or claimed for these tools.
Reviewer closed, device retired, existing tab returned to public GROUND menu.
No runtime/default/deploy/native/security change; no Cursor paid retry.

Primary Earth FPS and NVIDIA startup still require a useful, measured fix.
Full product/mobile/XR/water/geography goals remain open. Do not confuse this
closed candidate screen with progress in shipping renderer performance.
