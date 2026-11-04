# Immutable Diagnostic GPU Resource Snapshot

Source-owner successor: docs/scene-resource-capture-2026-11-04.md now adds an
explicit false-default copy capability/accessors and passes actual25-resource
owner readback. The dated missing-COPY_SRC audit below explains the predecessor;
ordinary mode intentionally still has original usages. Full selected-frame/
shader-bank/tile/submission/replay gates remain open.

## Implementation

`rhi/gpu-resource-snapshot.mjs` is a diagnostic ESM owner, not loaded by ordinary
game startup. It preflights a bounded capture plan before allocating a single
readback buffer: unique resource IDs, aligned effective buffer ranges, COPY_SRC,
single-sample 2D textures, actual format/size/layer/mip metadata, padded copy row
layout and a default256MiB staging/device-limit budget. Supported formats are
r32float, RGBA8 linear/sRGB, RGBA16F and RGBA32F; compressed/depth/MSAA/3D reject.

`encode` records copies at the caller's exact command-encoder position. `submitted`
must only be called after submitting that encoder, then maps the single buffer,
removes padding into independent owned byte arrays and retires it. Plans and
descriptors are immutable; borrowed GPU handles are snapshotted separately and
never destroyed. `close` drains a pending map rather than destroying underneath
it. Unsubmitted close retires only the owner buffer; callers must discard the
corresponding unsubmitted encoder. Encoding errors similarly require discarding
the encoder, not continuing with a partially recorded snapshot.

No global async fence, giant shader, driver alteration or continuous readback was
added. Unsupported/resource-budget failures must abort the diagnostic, not reduce
the real scene's textures or pretend a partial capture is complete.

## Actual GPU Witness

Serve `tests/gpu-resource-snapshot.html`, its runner and the ESM together; runner
imports the ESM from its own directory for exclusive QA staging. The regular
source-tree import used by Node tests is `../rhi/gpu-resource-snapshot.mjs`.
Existing HTTPS16564, existing Chrome tab1570324723/browser4 reused; no new tab/
server/process. The QA owns its own small device, not the game's resource owner.

Real Ampere result:5 resources /24 texture subresources /1168 checked unpadded
bytes /16640 staging bytes per snapshot. Formats include sRGB8/F16/F32, odd3x5
dimensions, three mips and two layers, plus a nonzero buffer subrange. Captured
bytes are checked individually. Same encoder clears the sources after snapshot1;
snapshot1 preserves original bytes, snapshot2 observes every zero. Validation
scope and console warnings/errors empty. Both owners and all test resources/
device retired. Tracked result: `docs/evidence/gpu-resource-snapshot-20261104.json`.
This is GPU copy correctness, not image quality, shader timing or scene replay.
Final source and staged owner hashes match71b70db2; runner2f1c9936/HTML431f0a14
are recorded in the result. Seven independent Node mock tests pass for exact
padding/mips/layers/effective ranges, invalid inputs/budgets, one-shot ownership,
copy failure cleanup and close during successful/rejected deferred mapping.
Full Node suite3117total/3066PASS/51opt-in skips/0fail58483.9837ms. No Cargo/web
rebuild was required: ordinary startup does not load this diagnostic ESM and no
shader or engine/default resource usage changed. The real GPU run is separate
from these mock/source tests and does not waive the integration gates below.

## Required Full Specular Integration Still Open

Independent production-resource audit atd120a841 found all group0 buffers,
including the full GPU-updated character BVH and transactional relief replacement,
lack COPY_SRC; all scene textures also lack it. Original CPU objects are not
authoritative substitutes for GPU refit/mipmap/current rebase contents. Some
texture owners expose only views, not handles; sampler descriptor is not retained.
Group1 hit3/litColor also lack COPY_SRC. Existing primary flags cover only hit1/2.

Do not enable extra usages or captures for ordinary sessions. A bounded explicit
QA capability must propagate through actual owner creation/replacements, preserve
selected view-slot uniforms, exact sampler/view descriptors and resource identity,
then copy all resources immediately before Specular and fxTemp afterward in the
same encoder. Keep unchanged selected WGSL/layout and tile-major dispatch order/
depth. Scratch replay must respect overwrite/dependency semantics. Admission needs
resource closure/omission checks, byte identity, canonical output comparison and
GPU errors before any full-pass performance claim. No such full scene capture,
replay, profiling, default integration or FPS improvement is claimed here.

External profiler license/install answer remains pending; this work accepts no
EULA, changes no driver/security/counter setting and repeats no closed shader
candidate. It advances the existing full resource-closure gate, not a new
component microbenchmark or replacement for the original goal.
