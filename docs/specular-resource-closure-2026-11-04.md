# Specular Resource Closure

## Implementation And Evidence

`native/src/bin/wgsl-validate.rs --reflect` validates stdin with the existing
Naga 24 validator and emits per-entry-point bound-global usage. It uses
`ModuleInfo::get_entry_point` / `FunctionInfo[GlobalVariable]`, including called
helpers, rather than a regular expression over declarations. Default validation
output and the 4 MiB input limit remain unchanged. Unknown options now fail.

`tools/inspect-specular-resources.mjs` uses the existing shared transport loader
and production builder without research transforms. Its explicitly recorded dry
Earth parameters are NOT a capture of a running application's selected bank.
Each module has a SHA-256 and byte length. Generated evidence:
`docs/evidence/specular-resource-closure-20261104.json`.

| Shared stage | Used bound resources |
| --- | ---: |
| Prepare | 8 |
| Expand | 20 |
| Local Lighting | 9 |
| Solar Lighting | 12 |
| Compose | 11 |

Expand includes scene geometry, material textures, sampler, terrain texture,
terrain patch, water surface, global relief and stage records. Solar includes
night texture and a different scene subset. Prepare reads G-buffer/litColor;
Compose additionally reads incoming fxScratch and writes fxTemp. All stages
read tile parameters and use the tile-local record buffer. A query-only image
use still needs the actual image descriptor; do not drop it as an unused binding.

Reproduce in PowerShell after building the host (set CARGO_TARGET_DIR explicitly
if using a shared target). Serialize Cargo generation and the full Node suite:

```powershell
cargo build --offline --manifest-path native/Cargo.toml --bin wgsl-validate
$env:AIR_WGSL_VALIDATE = '<target>/debug/wgsl-validate.exe'
node --test tests/wgsl-resource-reflection.test.mjs tests/specular-resource-inventory.test.mjs
node tools/inspect-specular-resources.mjs
```

Actual cached Cargo build passed in 11.88 s; eight focused tests passed with
the freshly built executable, including every production stage's exact binding
closure. Tests independently cover transitive calls, distinct entry points,
unused/unbound exclusion, sorted bindings, vertex/fragment/compute stages,
storage writes, texture reads/stores/queries, invalid WGSL and CLI compatibility.
Serialized full Node suite with the explicit new Naga host: 3105 tests,
3067 passed, 38 skipped, zero failures; 52354.2878 ms. Skips remain opt-in
fixtures/platform gates, not evidence those unexecuted gates passed.

## Invariants And Limits

- Usage is the raw Naga 24 GlobalUse contract, not executed-branch telemetry.
  Buffer atomics are READ|WRITE; ATOMIC describes image atomic usage in this
  version. Do not infer absence of atomic operations from `atomic: false`.
- `type` and `addressSpace` are diagnostic Rust Debug strings, not a stable
  serialized ABI, buffer layout, texture-view or sampler descriptor. Private and
  workgroup globals are deliberately not reported as host bindings.
- No GPU pipeline, dispatch, image or timing was executed by this tool. No shader
  math, default, native parity, public asset or performance change was made.

The inspected root-ray/atmosphere fixtures are partial component captures, not
resource-complete Specular replays. Native `pro-trace-probe` is a small primary
oracle; staged compilation probes are not full secondary replay either. For a
real full-pass replay retain the selected compiled bank/layouts, all used buffer
bytes and binding offsets, texture contents/mips/views/samplers and dimensions,
same-frame pre-Specular G-buffer/litColor/fxScratch, tile parameters, dispatch
order/depth, and canonical output. Preserve tile-major Prepare/Expand/Local/
Solar/Compose execution because scratch is reused. Check poison/omissions,
complete outputs and GPU errors before accepting timings.

Hardware profiling is still the next performance decision gate. The verified
Nsight installer remains unexecuted pending the existing license/install answer;
see `docs/gpu-profiler-preparation-2026-11-04.md`. Do not build another partial
fixture and label it the expensive whole pass, or repeat closed shader guesses.
