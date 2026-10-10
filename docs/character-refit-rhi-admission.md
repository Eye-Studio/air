# Character Refit RHI And Frame Admission Candidate

## Actual State
Full-mesh shared kernels were executed on Vulkan in character-shadow-gpu-refit.md.
This continuation adds the JS owner/scheduling layer; it is NOT imported by
the game/index. Its actual browser GPUDevice execution is now recorded below.
Existing ordinary gameplay/publicc0b3934 is unchanged. No FPS improvement claim.

## Refit Owner
rhi/character-shadow-refit-pass.mjs creates four async pipelines with one explicit
six-binding layout. Cached plan/output/base resources seed metadata once and
topology while they own the output region. Plan swaps or overlapping packet writes
invalidate that ownership and reseed topology on reuse; every encode snapshots
positions/UV/model and rewrites GPU input. Borrowers must not externally overwrite
these packet regions while the pass owns them.
Body and each depth own distinct96B uniforms; reset/transform/leaves/deepest-first
reduction execute before consumers on one encoder. No per-frame GPU allocation.
Current CPU pose/uniform snapshots still allocate; measure before optimizing them.

Plan provenance/address validation runs on the owned snapshot. New
engine/character/shadow-gpu-input.mjs requires affine model and bounds the absolute
transform sum below MAX_F32/16, covering rounded intermediate products/additions
and leaf padding. This prevents cancellation hiding f32 overflow. It is NOT a
CPU/raster bitwise equivalence proof. Tiled/negative/large finite UVs remain valid.

encode reserves ONE outstanding encoder. A new encoder cannot overwrite queued
pose/uniform data before the previous command is submitted. The owning RHI MUST
call afterSubmit immediately after queue.submit on that same device/encoder;
this hook is a trusted host protocol, not an authenticated proof of submission.
After GPU-side failure/partial encoding, abort closes the pass; never retry a
partially recorded encoder. dispose requires submitted/abandoned ownership and
fences all owned resources; it never destroys the borrowed character output.

Opaque publications expose no status buffer. reduceStatus validates original
encoder/current owner/one-shot token and calls scalar frame admission directly.
Tokens cannot be copied/forged or reused after submission. Callback failure closes
the pass, and explicit abort plus fenced cleanup retains the original error.

Cursor RHI jobfe0318cb TIMED_OUT241.094s, two allowed files/no scope violation,
no final result. Coordinator salvaged/reviewed source; repaired broken test helper,
whole-preflight reentry guard, storage sizing, submission ownership, private token
admission and error poisoning. Independent Codex review found stale topology on
A/B/A plan swaps; coordinator repaired region ownership and added a regression
covering plan swaps and overlapping bases. Eleven mock scheduling/lifecycle tests PASS; three
finite-transform tests PASS. This is not an accepted Cursor completion or GPU run.

## Shared GPU Scalar Admission
engine/render/frame-buffer-admission-source.mjs is renderer-layer WGSL, independent
of water optics. Optional bufferStatus in rhi/water-frame-admission-pass.mjs joins
its scalar status into the same global rejection bit used by the existing image
composition. Status0 accepts; any nonzero value rejects. Zero never clears a
water-view rejection. Existing preparePost resets accumulation after a previously
rejected frame; compose retains independent accepted image/history on rejection.
The optional pipeline is not compiled for callers with bufferStatus=false.

Actual native/src/bin/water-frame-admission-probe.rs buffer mode executed exact
shared WGSL on RTX3060Ti Vulkan/NVIDIA617.14 and DX12/32.0.16.1714. Seven paired-eye
cases per backend: accept, reject1, recover, reject2, rejectu32MAX, water rejection
despite scalar0, recover. Every19x13 RGBA16F output/history pixel, rejection flags,
post-reset words and status census matches the reference. No scene/image/FPS claim.
Evidence .air-agents/evidence/character-scalar-admission-v2-20261010/{vulkan,dx12}.txt;
sources.json records the exact exported WGSL hashes. Separate portable host
admission test checks optional compilation, status binding and borrowed lifetime.
Export the five exact shared WGSL files plus hashes to a fresh directory,
then run the standalone feature-off GPU probe:
```
cargo build --offline --manifest-path native/Cargo.toml --no-default-features --bin water-frame-admission-probe
node tools/export-frame-admission-probe.mjs <shader-directory>
native/target/debug/water-frame-admission-probe.exe <shader-directory> vulkan buffer
native/target/debug/water-frame-admission-probe.exe <shader-directory> dx12 buffer
```
These checks do not certify default-Jolt/native game parity or the JS GPU adapter.

## Remaining Integration Gates
Wire character pose/plan publication, scene buffer packing and admission in
ordinary RHI before all ray consumers. Match raster transforms, preserve all-eye
and temporal history semantics, test rejection/recovery and device/scene teardown.
Measure full gameplay CPU/GPU with same settings and on M4 before publishing.

## Actual Browser JS Execution
tests/character-refit-gpu.html/.mjs imports the production candidate JS factory
and exact shared kernels. tools/export-character-refit-browser.mjs snapshots
and hashes one fixture input, exports binary poses/reference packets/indices and
seven source hashes to a fresh evidence directory. Browser verifies every hash
and the exact94800-triangle/five-authored-pose contract before GPU execution.
Adapter reports nvidia/ampere (description/device unavailable); no M4 evidence.

Actual28 executions PASS: five authored poses twice each at bases0/192, plus
small/full plan swaps and injected GPU status1/reset recovery at each base.
All UV/topology/padding bits match, XYZ/bounds differ by at most3.0517578e-5
in the rotated fixture (identity1.4551915e-11); every actual GPU triangle/child
is strictly inside its actual GPU ancestor bounds. Prefix/tail poison survives;
small-plan inactive regions match the complete preceding packet snapshot.
Status injection happens AFTER refit, specifically testing private scalar
publication, not the transform-overflow kernel or color/history composition.

Actual intentionally UV-corrupted shader is rejected at packet word1516801;
failure cleanup completes. Main source is not modified for this negative control.
Fenced pass cleanup, explicit unmap/destroy and scope/device cleanup cover failures.
Read-only Codex Chandrasekhar review found inactive-suffix, failure-cleanup and
input-hash TOCTOU gaps; all repaired. Reviewer did not independently rerun GPU.

Evidence: .air-agents/evidence/character-browser-refit-v4-20261010/manifest.json,
browser-result.txt, browser-errors.json, browser-pass.png, negative-uv.txt.
Reproduce by exporting authored fixture to a fresh directory, serving repository
via tools/static-server.mjs bound127.0.0.1, then navigating existing QA tab to
/tests/character-refit-gpu.html?fixture=/<export-directory>. Add negative=uv for
the intentional corruption. Local HTTP loopback is only this GPU QA route;
public/LAN HTTPS requirement is unchanged.
No gameplay activation, visual shadow acceptance, M4/native parity or FPS claim.
