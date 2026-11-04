# Unchanged Captured Specular Replay

## Method

`native/src/bin/specular-replay.rs` is an explicit diagnostic executable, not a
new game renderer or a replacement native shader path. It reads the AIRSPC01
frame produced by the browser, creates its exact captured explicit layouts and
WGSL entry points, restores all captured inputs and dispatches the captured
tile-major schedule. It does not regenerate shaders or use native tile planning.
Current scope is grouped passes, default2D views, separate zero-offset buffers
and RGBA16F output; unsupported variants reject rather than approximate them.
The parameter buffer binding is the current producer's16-byte range plus each
captured dynamic offset, not its entire allocation. There is no source alias
reconstruction because the current file does not encode allocation identities.

Every repeat restores all input bytes, including the scratch and tile parameters,
then fills the independent output with half NaN0x7e01. Post-pass readback strips
row padding and compares EVERY half word against the browser's saved fxTemp.
It reports exact mismatches, first pixel/channel, nonfinite count and maximum
finite absolute error. A mismatch fails the process; no tolerance is implicit.
Two repeats are execution/restore checks, not a performance sampling protocol.
Optional whole-pass timestamps preserve one grouped compute pass; uploads,
poison initialization and readback copies are outside its measured interval.

`native/src/bin/specular-replay/capture_io.rs` bounds the header/JSON/payload and
checks exact file extent, contiguous byte parts, resource identities, complete
texture mips/layers, descriptor extents, packed tile parameters/coverage and
schedule/layout references. Independent review caught silent sampler defaults
and missing dynamic-buffer/storage-format agreement. These now fail CPU
admission, with specific mutation tests. Full device capability/WGSL validation
still belongs to wgpu's validation scope. No CPU check is called GPU validation.

One narrow Codex worker implemented only the loader. A separate read-only worker
reviewed replay correctness. Coordinator owns GPU replay, fixes and integration;
both workers are closed. Cursor executor breaker remains unchanged, with no
paid retries. No browser/native app window, driver, security or compiler flag
was changed by this executable.

## Reproduce

```text
cargo test --offline --manifest-path native/Cargo.toml --bin specular-replay
cargo run --offline --manifest-path native/Cargo.toml --bin specular-replay -- CAPTURE.airspc vulkan
specular-replay.exe CAPTURE.airspc vulkan specularCompose
specular-replay.exe CAPTURE.airspc vulkan mutate-input
```

The last two are deliberate negative controls and must exit unsuccessfully.
`mutate-input` clears only litColor HDR group1:4 pixel(0,0), retaining the original
expected output. It does not modify the capture file. DX12 is an explicit backend
option but is NOT accepted by the Vulkan run. Use the existing shared Cargo target
if desired; serialize Cargo shader generation with the full Node suite.

## Actual RTX 3060 Ti Result

Input is the433940241-byte frame582/full788x559/12-tile capture documented in
`docs/specular-frame-capture-2026-11-04.md`, SHA-256
`577dbfb2361a33e0699a333f712e4ea95ff1861bf44cb55acf63189ac9af80e1`.
It contains the actual full-relief browser source bank, not a native approximation.

Initial Vulkan pipeline wall times: Prepare37.9082 ms, Expand6035.6113 ms,
Lighting39834.2366 ms, SolarLighting124096.5073 ms, Compose45.6599 ms.
Both full repeated outputs were bit-exact, with zero nonfinite/mismatch values.
This initial executable preceded the additional timestamp/admission checks.

Reviewed timestamp-enabled run also has two bit-exact complete outputs. GPU
intervals were2.033280 and2.065696 ms. Its pipeline creation times were12.9522,
192.6491,111.7409,165.3906 and13.8413 ms. This warm observation is consistent
with driver caching, but it is not a portable cache guarantee or browser cache
acceptance. The cold SolarLighting compile being approximately124 seconds in
Vulkan as well as approximately123 seconds in the browser rules out blaming
only a Chrome/D3D12-specific compiler path for the observed long compile.
It does not identify the driver optimizer's internal cause.

Omitting Compose caused all1761968 output half words to remain NaN/mismatch,
on both repeats, and exit1. The test therefore detects an unwritten output.
The first mutation experiment cleared fxScratch group1:8 pixel(0,0) and remained
exact: the captured Compose source takes litColor for this opaque overview, not
its pass-through branch. That was an inactive-input control, NOT a successful
sensitivity witness. The final mutate-input mode instead clears litColor
group1:4 pixel(0,0); both repeats fail exactly3 half words, maximum absolute
error0.37158203125, no nonfinite values, exit1. Thus the actual used input and
unwritten-output controls are distinct and both recorded.

Final-source normal mode again passes two complete exact outputs, whole-pass
intervals1.781152/1.782208 ms. These are observations, not a speedup claim.
`docs/evidence/specular-native-replay-20261104.json` retains all JSON result lines,
initial/reviewed/final identities, negative controls, source and final EXE hashes.
Raw capture and executable remain local/untracked. The final full Node suite
passes3203total/3151PASS/52skips/0fail,67449.8851 ms, serialized after Cargo.
The original four loader test groups passed; the reviewed admission adds a fifth
group covering both concrete review findings and storage/scratch agreement.
Final cargo test5/5PASS,0.02 s; offline gl-native checkPASS10.86 s with54existing
warnings retained. No npm build was repeated: this change adds native diagnostic
code/docs only, not browser modules/assets. Cargo's shared WGSL validation is
recorded separately from the actual captured-WGSL GPU execution above.

This orbital overview has outputEqualsIncoming=true; it does NOT establish
that omitting Expand/Lighting/Solar would be caught. Ground-level reflected
contribution coverage and another canonical view remain REQUIRED.

## Limits

No game-default shader/math, scene, quality, public runtime or native UI changed.
No accepted Earth FPS improvement or portable performance budget follows from
two isolated Vulkan intervals. Original water/geography/parity/mobile/XR/store
requirements remain open. This establishes a real reusable full-pass test path,
not completion of the engine or an optimization candidate. Next use a useful
reflected ground view and attribution/profile evidence before changing transport.
