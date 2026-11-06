# Body Query Buffer Owner And Numerical Execution

## Actual Result And Scope

The shared body-query prototype now has a bounded WebGPU RHI owner and has
executed on real RTX3060Ti/Dawn0.6.2/D3D12 hardware, not only compiled.
All11,463 exact captured active Prepare rays match the direct canonical reference
BIT-FOR-BIT, including5,719 positive intersections and zero nonfinite results.

Queued output and independently selected reference roots have identical SHA-256:
`0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36`.
This establishes the selected query packing/execution interface, not full Solar
shading, original browser image equality, whole-planet quality, native Rust/wgpu
or Metal execution, VR parity, startup/FPS/thermal acceptance or full goal completion.

## Resource Owner

`rhi/webgpu-body-query-batch.mjs` owns ONLY group3 requests/results. Admission
checks a nonempty32-byte query stream, dispatch bounds, maxStorageBufferBindingSize,
maxBufferSize and default32MiB combined budget BEFORE allocating. Raw bytes are
copied without f32 repacking, preserving signed zero/padding/NaN payloads. Every
result starts with explicit u32 poison0x7fc0a111. Empty callers must skip.

The owner captures device identity, opaque snapshot/view tokens and frame index.
Wrong device/snapshot/view/frame rejects before encoding. Caller-owned groups0..2
remain external; the owner binds its own group3 and records at most once. Partial
allocation/upload failures destroy only owned buffers. After any recording,
disposal requires a completion fence; resolved/rejected fences both destroy
owned buffers, with rejection propagated. Repeated disposal is idempotent.
Tokens are a host invariant, not independent GPU attestation of scene contents.

This is a backend-specific RHI wrapper around one shared WGSL/ABI, not duplicated
terrain/game physics logic. It is NOT wired into ordinary browser/native graphs.
Current API uploads CPU query bytes for QA. A real GPU producer/count admission
path, readiness/generation witnesses and current-view consumption are still needed
before using it to reduce ordinary Solar compilation/work.

## Independent Input Paths

`tools/body-query-dawn-qa.mjs` verifies complete capture SHA pins by streaming,
but loads only three selected scene buffers:0:0,0:16,0:18, total21,789,772bytes.
Their original/published bytes must be identical. One file handle covers each
capture's metadata, selected reads and bounded full-file hash; it never allocates
the whole434MB texture/resource payload. Selected extents and duplicates reject.

Original capture7ec4d923... supplies the direct reference root and actual
source-derived Prepare ABI. Published capture3f8f7dcb... supplies the queued root
(WGSL69a59569...). The exact Prepare dump has independently pinned capture/stage,
tile5, payload hash and raw active ray digest. Current DX12 input digest:
2bb70f552b725e816b4ce323bf2b9de3e794ded4ced3732a8c1f0d1cddce353b.
Input fixture details: docs/exact-relief-rays-2026-11-06.md. This run uses the
DX12-produced ray set; allowing a separately pinned Vulkan-produced ray file
does not itself establish Vulkan execution.

The reference shader reads the original384-byte GPU records directly; the query
shader reads packed32-byte requests copied from their six original f32 words.
It does not compare two CPU-reformatted vectors. The reference reinterprets the
raw buffer as12query-sized chunks per record, uses the independently derived
flags/origin/direction offsets, and guards record count. Its larger output's unused
tail remains poisoned; inactive original records contain only the expected -2.

## Executed Controls And Retained Data

- Actual query vs indexed reference:0word differences,0nonfinite,11,463rays.
- All direction words replaced with zero in a fresh batch:11,463misses and an output differing from the positive-root baseline.
- Root dispatch omitted in a fresh batch:all11,463explicit poison words remain.
- Separate offline mapping verifier checks every retained hash/extent, ordered indices, inactive reference records and all720,896unused reference tail words.

The artifact-producing run terminates queries-verified/exit0 in4.346s with
no shader diagnostics, uncaptured/validation/device-loss errors or cap hit.
Observed pipeline creation1.499s/1.405s is NOT an A/B performance result.
No optional features, unsafe toggles, driver/security/counter/cache policy changes.

Initial child execution succeeded numerically but its JSON put ok after other
fields; strict whole-line protocol correctly refused it. Final producer emits
ok first; no midline parsing or guard relaxation. Review additionally found an
unobserved cleanup fence when there were no batches; explicit await/catch fixes
that and a CPU rejection mock covers it. Later terminal runs reflect these
specific protocol/cleanup/artifact changes, not an unchanged timing sweep.

115focusedtestsPASS/0skip include owner admission/raw-byte/lifecycle mocks,
fixture/reference/cleanup tests, an actual PowerShell acceptance-block matrix
(20rejection cases +compile modes +retained successful record), and independent
readback corruption tests. These are not the full repository suite. One Codex
specialist owned owner/tests and reviewed coordinator integration; completed/closed.

## Reproduce

```powershell
powershell -NoProfile -File native/tools/measure-dawn-compile.ps1 `
  -Capture .air-agents/sky-fusion-217-20261106.airspc `
  -Backend d3d12 -Stage bodyQuery `
  -DawnModule .air-agents/dawn-node-062/node_modules/webgpu/index.js `
  -OutputDirectory .air-agents/FRESH-QUERY-QA `
  -OriginalCapture C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc `
  -RayDump PATH-TO-TILE5-DX12-EXACT.airrays
node tools/verify-body-query-readback.mjs .air-agents/FRESH-QUERY-QA
```

The shared guard distinguishes runtime-qa from compile-only modes, enforces
typed result counts, actual negative controls and strict error/non-fallback
admission, and retains its120s/6GiB/free4GiB/16MiB-log sampled limits. It owns
only its child, not Chrome or other game processes. No owned child remains.

Raw reports/logs and losslessly compressed request/index/readback buffers:
docs/evidence/body-query-runtime-20261106/. The independent verifier also reads
the tracked .bin.gz files with bounded decompression; it is an offline
consistency check, not cryptographic GPU attestation or image acceptance.

Next: actual GPU gather/root/consumer dependency scheduling, preserving current
distinct ray origins and one/two surface-bias applications exactly. No previous
frame cache, origin substitution, source-data/header shortcut or lowered quality.
Require producer-omission controls, whole-image equivalence and whole-component
cost before ordinary activation. Publicd582/full original goal remains ACTIVE;
no runtime rendering changes or deployment occurred in this milestone.
