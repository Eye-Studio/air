# Pro Factory Module Validation

## Method

`tools/export-pro-shaders.mjs` loads the requested tree's ring, wave model,
water/wetness registrations, ray chunks, manifest and actual
`rhi/webgpu-pro-pipelines.js`. A capture-only device records the WGSL and compute
entry points passed by that factory. It requests the factory's core, reflection
and optional orders; family aliases expand through production `compilePass`.
No legacy monolithic native export is substituted. Scene capability flags are
explicit. The device is a mock: its empty compilation messages are NOT evidence
of validation. Validation happens separately in pinned Naga24.

Fresh output directories reject stale reuse. Each manifest records the absolute
source root, directly loaded source hashes, capabilities, module hashes/bytes,
entry points and actual bind-group layout descriptors. Registration dependency graphs are not fully hashed; final
WGSL hashes identify the actual validator inputs. Other factories, post,
character, standalone liquid and dynamic runtime specialization remain outside
this command's scope. This is not an all-engine coverage certificate.

```powershell
node tools/export-pro-shaders.mjs .air-agents/releases/ground-ui-20261013 .air-agents/pro-fresh
$files = Get-ChildItem .air-agents/pro-fresh/*.wgsl | ForEach-Object FullName
# Build the standalone validator as documented in tools/wgsl-check/Cargo.toml.
& .air-agents/wgsl-check-target/debug/air-wgsl-check.exe @files
```

Repeat with `--local-world`, `--opaque-primary`, and both flags to cover four
capability combinations. These are source variants, not four real scene runs.
Run `node --test tests/export-pro-shaders.test.mjs`; set
`AIR_SHADER_SOURCE_ROOT` explicitly to test another checkout rather than the
coordinator tree. Tests cover staged family expansion, entries, source/module
hashes, absent primary glass, fresh output and invalid roots/capabilities.

## Evidence And Limits

Selected root `ground-ui-20261013`, 2026-10-16: all four captures completed;
Naga exit0 for 21+17+21+17 = 76 module variants. Logs/manifests are under
`.air-agents/selected-pro-{all,local,local-glass,world-opaque}-20261016/`.
The prior selected native assembler produced only monolithic family outputs;
the previous Direct document's staged-output reproduction was incorrect and
is corrected. The 76 successful checks do not include GPU driver compilation,
pipeline layouts, images or performance. No application was closed/restarted,
and no public deployment was made by these checks. Original parity, frame
budget and user-visible water/world gates remain open.

## Actual Vulkan Compilation

`tools/pro-pipeline-check` is an independent pinned wgpu24 workspace, not an
application/Jolt build. It compiles ONE module selected by label from the
capture manifest, verifying byte length and SHA-256 before adapter creation.
It maps the captured scene/pass/transport group layouts, supports the current
compute-only 2D descriptors, applies equivalent WebGPU defaults and rejects
unsupported dimensions or multisampling rather than silently changing them.
It creates a real compute pipeline under a validation error scope. It does
not dispatch, allocate scene data or prove image correctness/performance.

```powershell
$env:CARGO_TARGET_DIR = "$PWD/native/target"
cargo build --locked --offline --manifest-path tools/pro-pipeline-check/Cargo.toml
native/target/debug/air-pro-pipeline-check.exe .air-agents/selected-pro-layouts-20261016 pro-directCompose vulkan
```

Use an owned-process watchdog for uncertain modules: the first `glossyExpand`
attempt was stopped at the60s guard, not restarted. Never kill/restart the
user's application or browser to stop this independent compile test.

Actual selected-root RTX3060Ti Vulkan driver617.42:
- Direct compose, shader SHA256 f54529dcf48a22dad15d601c67a4d3451cd2580ac32946794dee9762aba4fbda:
  corrected hash-verifying helper PASS, module9.251ms/pipeline136.829ms.
- Glossy expand, SHA256 dee4f978e11ccfe8c50fc9517658d733249a87240a4dce867c7ce9ad6def88e8:
  original helper module54.679ms; pipeline not finished by60s; owned process
  watchdog stopped it. One sample showed2.62GB working set. No compile PASS.
  That original helper printed a claimed hash only; coordinator capture hash
  identifies the unchanged input, but do not call it probe-verified SHA proof.

Logs: `.air-agents/selected-pro-layouts-20261016/{direct-verified-compile.log,
glossy-expand-compile.stdout.log,glossy-expand-compile.stderr.log}`. Browser
Chrome/DX12/Metal compilation is NOT tested by these Vulkan outcomes. No cold
cache guarantee: persistent driver caching can influence durations.

Codex Nash independent source review found descriptor dimensionality, default
handling and missing SHA enforcement defects. Follow-up also found malformed
explicit JSON values silently defaulting; these now reject rather than coerce.
Corrected with four passing Rust tests including same-length tampering and
malformed descriptor rejection. Exporter four tests pass
on both primary and selected roots. Remaining dominant glossyExpand path still
loads and returns a whole nested continuation record: investigate bounded
staging/indexed state using exact semantic oracles and actual GPU checks, not
by disabling water/atmosphere/reflections or promoting compile-only evidence.
