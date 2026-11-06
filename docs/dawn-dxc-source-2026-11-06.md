# Dawn Generated Shader And DXC Cost

## Confirmed Result

The published captured Solar still compiles slowly. An opt-in standalone Dawn
dump identifies DXC, shader model cs_6_8, row-major matrices, IEEE strictness and
O3. Actual compiler identity in DXIL: dxc(private)1.9.0.5517(9757d44fa).
The 111848-byte / 3562-line generated HLSL becomes 104906 lines of DXIL text.
Disassembly lines are NOT machine instructions, register pressure or GPU time.

| Actual operation | Observed time |
| --- | ---: |
| Dawn Solar createComputePipelineAsync, dump enabled | 24983.703 ms |
| Owned Dawn Node process, including dump/lifecycle | 25.542 s |
| Standalone DXC CLI on extracted HLSL, same compiler DLL | 23.681 s |
| Final small Prepare DXC CLI smoke | 0.081 s |
| Final normal/default Prepare Dawn process smoke | 0.572 s |

Both Solar compiles terminate exit0. No optional GPU features, validation
relaxation, shader arithmetic/budget/resource/default changes were made.
The CLI preserves O3, Zpr, Gis, cs_6_8, dawn_entry_point and HV2021, plus Dawn's
documented structurize-loop-exits-for-unroll workaround. It uses an SDK CLI
executable, the EXACT shipped Dawn dxcompiler.dll and an SDK validator, copied
to an isolated QA directory; no installed system binary was replaced.

Crucially, the complete normalized DXIL disassembly from CLI equals Dawn's dump,
not merely a matching source or a selected function. Both have internal shader
hash46436ecc47bbde7f64d68caae687878f. Whole normalized text SHA-256:
`44f1d51f8867af95d61b7985e009fb9d0c1e03f69c0eabea8d1874cd38a0f033`.
Compiled CLI object:637996bytes/SHA-256
`e11ce4348afcd981594348df101ff853fd349e7c1a987b16dd19ef0764cffd27`.

This independently reproduces substantial cost inside the HLSL/DXC path with
the same resulting shader, without WebGPU, Tint translation or GPU PSO creation.
It is NOT a precise subtraction of Dawn phases: process startup, CLI/COM call
paths, validator/library setup, diagnostic output and ambient/cache state differ.
Do not claim a95% phase share, a driver fault, an ordinary Chrome startup fix,
an FPS improvement, native/browser image parity or universal compile performance.

## Tool Contracts And Sources

`tools/dawn-capture-compile.mjs` accepts one extra exact opt-in --dump-shaders
argument on D3D12 only. Default creation options remain backend-only. Dump mode
adds ONLY dump_shaders; no allow_unsafe_apis, disabled validation/robustness or
compiler optimization-policy change. Mode is recorded in both JSON records.

The initial small dump revealed C++ stdout interleaving with Node JSON writes.
The guard correctly refused that result despite child exit0. Final dump mode
routes JSON to stderr and native shader text to stdout; normal mode keeps its
old stdout JSON behavior. No midline JSON guessing is used. The report and
initial interleaved dump are retained, not overwritten.

`tools/extract-dawn-hlsl.mjs` performs bounded16MiB/fatalUTF8/single-handle reads,
requires one ordered HLSL/DXC-flags/DXIL block and the exact observed flag set,
resolves the DXIL compute-model metadata reference, and preserves generated
HLSL except CRLF normalization. It rejects external includes and unknown flags.
`compareDawnDxil` compares the entire normalized assembly, retaining hashes.
The extracted HLSL SHA-256 is
`37f0199818c979bf6fe9f067ce64f44eeb2aab2e4348d63cfa4d5ccd8f57c789`.
Dump SHA/source-WGSL SHA/provenance are in retained reports.

Official source references, inspected as implementation context rather than
the exact packaged Dawn revision:
[Dawn ShaderModuleD3D12](https://raw.githubusercontent.com/google/dawn/main/src/dawn/native/d3d12/ShaderModuleD3D12.cpp),
[Dawn ShaderUtils](https://raw.githubusercontent.com/google/dawn/main/src/dawn/native/d3d/ShaderUtils.cpp),
[official Node package API](https://github.com/dawn-gpu/node-webgpu).
The installed npm version and actual binary hashes, not current upstream main,
identify this measured executable. This is not a Chrome-equivalent build claim.

## Reproduction And Guard

```powershell
powershell -NoProfile -File native/tools/measure-dawn-compile.ps1 `
  -Capture .air-agents/sky-fusion-217-20261106.airspc `
  -Backend d3d12 -Stage specularSolarLighting `
  -DawnModule .air-agents/dawn-node-062/node_modules/webgpu/index.js `
  -OutputDirectory .air-agents/FRESH-DUMP -DumpShaders
node tools/extract-dawn-hlsl.mjs .air-agents/FRESH-DUMP/stdout.log .air-agents/NEW.hlsl
powershell -NoProfile -File native/tools/measure-dxc-source.ps1 `
  -DxcExecutable .air-agents/dawn-dxc-cli-20261106/dxc.exe `
  -Hlsl .air-agents/NEW.hlsl -OutputDirectory .air-agents/FRESH-DXC
```

CLI executable SHA7c6918a0e2d4e437629fa8549f5ce800970494780f363bbbe1e3d3034f435aee;
compiler SHA04cf618004bf19f789f54e8931c7f7106223bccd354b093c4ff725c748512602;
validator SHA77e039c905030a641e53658a008b74e90635a5ea9b6b79eabd0f2003bdfca59a.
The isolated directory contains local copies of SDK10.0.26100.0/x64 dxc.exe and
dxil.dll, and webgpu0.6.2/dist/win32-x64/dxcompiler.dll. Versions differ intentionally
and are disclosed; DLL version output confirms the packaged compiler was loaded.
Standalone warnings about generated equality parentheses are retained, not hidden.

Both guards own one hidden child, poll120s/6GiB/free4GiB and cap combined logs
at16MiB. Sampling is not an OS hard resource quota. Review identified synchronous
CIM/RPC as an avoidable watchdog stall; final guards use shared
native/tools/compile-memory.ps1, a local GlobalMemoryStatusEx snapshot instead.
Long Solar measurements precede that host-only polling change; final small
Prepare smokes exercise the final launch/report paths. Positive UInt64 memory
snapshot and PowerShell parsing are separately tested, not inferred from smoke.
No owned child remains; no extra terminal windows or system/security changes.

29focused tests PASS,0skip: mode/options/provenance mocks, guard source contracts,
actual Windows memory helper, PS parser and strict extraction/comparison fixtures.
One Codex validator owned dump-mode tests and reviewed the watchdog; coordinator
integrated and ran hardware/compiler evidence. Cursor breaker unchanged.

Raw compressed dumps, reports, extraction/comparison JSON and test log:
docs/evidence/dawn-dxc-source-20261106/. Original large dump and object remain
local QA artifacts, not game assets. No production rendering change/deploy.
Public remains d582807f/full original goal ACTIVE. Next investigate structural
growth in the exact generated shader, rather than repeating rejected wrapper,
loop-spelling or precision/budget shortcuts. All ordinary visual/FPS gates stay open.
