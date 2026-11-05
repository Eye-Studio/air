# Native DX12 Compilation Attribution

Previous continuation was PROGRESS:421083610 recorded actual browser module vs
pipeline API walls. This successor decomposes the native DX12 boundary without
changing shader code, compilation flags, validation policy or dispatch order.
It is not a Chrome compiler profile or a performance optimization.

## Implementation And Boundaries

Opt-in native feature `dx12-compile-timing` maps to vendor
`wgpu-hal/air-compile-timing`; default OFF. Hooks/module are cfg-gated out of the
ordinary backend. Even feature-on requires exact process-local selection:

```text
AIR_DX12_COMPILE_PHASES=specularSolarLighting
```

No other shader or environment value is admitted. Three sequential scopes:

- hlsl-lowering: Naga overrides/options, HLSL writing and entry-point resolution.
- hlsl-compiler-dxc (or fxc): the existing compiler wrapper, including result
  extraction and explicit DXIL validation; NOT just the optimizer alone.
- driver-pipeline-state: the existing CreateComputePipelineState API wall,
  including descriptor construction/accessors and profiling-scope overhead;
  excludes shader blob destruction. Not a driver-internal profile.

The helper emits started/ready/error JSON and finite elapsed milliseconds. An
unfinished lowering scope exiting via `?` emits aborted, not false success.
Broken stderr is ignored rather than breaking compilation. The helper reads no
clock/log for unselected work. Feature-on/env-off still performs admission
checks; it is not identical to compiling the feature out.

Halley owned only `air_compile_timing.rs` plus three pure selection/JSON tests;
coordinator integrated both Cargo manifests, module and exact backend scopes.
Read-only review found no blocking issue; clarified aborted-vs-error, API-wall
scope and descriptor flags vs actual compiler identity. Tests do not claim a
hardware failure-path injection.

## Actual Same-Source OFF/ON Run

Browser QA returned to its ordinary menu before the run; native game window and
existing HTTPS server were preserved. One owned sequential shell executed the
same feature-enabled debug replay binary with environment OFF then ON, each
with two restored output repetitions. Uses original frame217 plus the previously
validated exact shared integer-starHash substitution; no sky-term selection.

```text
cargo build --offline --manifest-path native/Cargo.toml --bin specular-replay --features dx12-compile-timing
specular-replay.exe CAPTURE dx12 probe-sky-candidate SOURCE_BOUND_PLAN NEW_DIRECTORY
```

ON selected Solar:

| Scope | Wall Time |
| --- | ---: |
| Naga HLSL lowering | 8.9342 ms |
| DXC wrapper + explicit validation | 11699.2029 ms |
| D3D12 pipeline-state API | 107.6239 ms |
| Enclosing replay stage | 11879.4844 ms |

Remaining63.7234ms is outside these three scopes, not silently assigned to one.
DXC-wrapper work dominates THIS run. This does not identify a particular WGSL
helper, optimization pass, cold driver cost or Chrome's76-second pipeline wall.
Native uses Naga and SDK DXC; Chrome uses its own Tint/compiler path.

Reported descriptor flags are DEBUG|VALIDATION, debugShaderCompilation=true.
Current upstream compile_dxc conditionally adds DEBUG/SKIP_OPTIMIZATIONS for that
DEBUG capability. That relationship is source-inspected, not captured effective
argument-vector telemetry. Do not equate this debug run with release/Chrome
optimization policy. No flags or validation were disabled to obtain the result.

OFF emitted zero phase records; ON exactly six complete selected records. All
four actual outputs and selected raw records match the prior uninstrumented DX12
candidate. Full output SHA-256:
`17322b46cfd944e2ccf5767654b6c47e91bece3d535fc75f2301628826f61dbc`.
The original browser exactness gate still exits1 (430 half-word differences
against the older browser reference, which also predates the intentional star
pattern change). This does not attribute every difference to stars; other ray
differences remain known. No tolerance or quality acceptance was added.
OFF/ON stage-wall differences are uncontrolled cache/order observations, NOT an
instrumentation speedup or an optimization A/B test.

Tracked compact input includes original logs and four checkpoint reports, without
large per-pixel mismatch lists. Independent analyzer requires silent disabled
control, same owner/compiler policy, complete ordered phase pairs, finite times,
an enclosing interval, distinct restored0/1 identities and unchanged full hashes,
source identities and checkpoint records. Missing/error/aborted/duplicate/
changed-control negative cases are tested.

```text
node tools/analyze-dx12-compile-phases.mjs docs/evidence/dx12-compile-phases-20261105-input.json NEW_OUTPUT
```

Raw input and derived result live in `docs/evidence/dx12-compile-phases-20261105-*.json`.
Feature-on44 Rust tests pass; actual feature-on build/run completed. Ordinary
feature-off gl-native check passes10.91s with56 existing warnings; feature-off
replay tests44 pass. Two focused analyzer tests include removal of identities
from BOTH reference and reports, and changed profileStages controls. Independent
review caught those admission gaps; fixed and the actual saved evidence readmitted
without GPU rerun. Final full Node3465 total/3410 passed/55 skipped/zero failures,
57717.5375ms. Final read-only review found no remaining issue in those fixes.

Local SDK dxc.exe help independently confirms -ftime-report, -ftime-trace and
-Fc support. A next compiler-internal investigation can use the exact captured
HLSL and matched arguments rather than installing Nsight or guessing a driver
issue. No such trace/export has yet been executed; the tool's existence is not
compiler-internal evidence.

Next target is the compiler wrapper/source complexity in a matched policy,
not Naga serialization micro-optimization or an unsupported NVIDIA-driver blame.
Chrome attribution remains separate. Primary Earth FPS/startup and all full-goal
requirements stay OPEN. No public deployment or rendering-speed gain is claimed.
