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
source root, directly loaded source hashes, capabilities, module hashes/bytes
and entry points. Registration dependency graphs are not fully hashed; final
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
