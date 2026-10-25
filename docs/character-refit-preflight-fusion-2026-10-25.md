# Character Refit Preflight Fusion

## Implementation

`engine/character/shadow-gpu-plan.mjs` shares a private dispatch-shape check:
owned plan, pose/model shapes, output base/capacity and u32 bounds. The existing
generic `validateCharacterShadowGpuDispatch` retains its original finite-only
contract. New `validateCharacterShadowGpuRefitDispatch` adds the existing
`shadow-gpu-input.mjs` finite/affine/conservative arithmetic-budget scan once.
`rhi/character-shadow-refit-pass.mjs` calls the complete fused preflight on its
owned packed pose/model snapshot before allocation/writes. Previously it scanned
the full pose twice. No validation bypass flag, retained mutable-input cache,
shader/ABI/geometry/sampling/default activation change or GPU readback.

Full mesh GPU refit remains explicit `characterGpuRefit=1`. This improves that
path, not default CPU refit or skinning. Default activation still needs broader
scene/M4/adapter acceptance and a supported user-facing option.

## Verification

Cursor refit-preflight-tests-20261025-v1-b45feb7d completed101.188s/exit0,
one allowed test file/no violations. Coordinator reviewed/integrated5 tests,
added actual RHI call-order/no-duplicate-scan check. Six tests compare acceptance
to the old two-validator composition: finite/mutated input, nonfinite positions/
UV/model, affine/overflow, foreign plan, shapes, base/capacity/u32 and immutable
failure paths. Existing19 admission/input/RHI ownership tests also PASS.
Full1255tests/1254PASS/0FAIL/1SKIP with explicit Naga; build PASS. No native rerun.

`node tools/character-refit-preflight-benchmark.mjs`: alternating240 measured
iterations after80 warmups, synthetic65691-vertex-sized packed pose (not a full
authored topology/skin/refit benchmark). Original median1.4998ms/p952.3342,
fused0.2967ms/p950.3225. This is preflight-only, not game FPS.

Actual same-tab trusted HTTPS4202 fixed Lab, qa=lab-front, scene seed0x414952,
framePerf/gpuPassPerf/characterGpuRefit=1, canvas1689x1221, full base passes ready:
candidate B1 appf7d89dc38e/characterf2c076e225, baseline A app8649377fdb/
character8ecc56d22b, candidate B2 again. Baseline artifact was retained from the
prior compact-Direct checkpoint; its runtime sources match current baseline
apart from build provenance and the reviewed preflight delta. No scene/settings
change between arms; images inspected, no new console errors.

CPU encode-submit medians B1/A/B2:4.8-5.0/6.4/4.7ms; CPU total11.45-11.6/
12.0-12.1/11.0ms. GPU15.86ms in all three, refit0.59ms. Scheduler/CPU tails
remain large, so do not claim a proportional FPS improvement or all-host gain.
This is evidence of reduced host preparation work, not a faster GPU kernel.

Separately, published290454 ordinary animated Lab with GPU refit was exercised:
CPU/GPU toggle, W movement (nonzero Ball speed), canvas-focused Space produced
a visible bent/jump pose; mesh/shadow visible, no new console errors. Initial
Space while the mode button retained focus activated that button instead, so
that earlier action is not jump proof. The public qa parameter is loopback-only
and ignored; this was ordinary animation, not fixed QA. Not all-scene/native/XR
or complete movement/contact acceptance. Keep CPU fallback and full silhouettes.

## Publication

Release23ade966271c55a37561a91aa1f2fa916cd742fa fast-forwarded to main.
Actions40166482944 build-push121088476397/deploy121088649816 both SUCCESS.
Trusted HTTPS verifier confirms build2026-10-25T05:42:40.552Z,
app.38fc35cdd8.js1491395B/character.f2c076e225.js832600B/styles.be87a848e6.css.
One real code deployment, no diagnostic Telegram sends. Source audit clean.

Actual same-tab public ordinary Lab with characterGpuRefit/framePerf/gpuPassPerf=1:
all base reflection/atmosphere READY05:44:13.819UTC, errors[], final image checked.
120 fresh samples GPU13.11ms/CPU10.00ms/encode3.80ms, refit0.59ms. W700ms and
canvas-focused Space100ms produced nonzero Ball speed and visible jump pose,
mesh/shadow remained present, errors[]. These public numbers are not matched
to the fixed local QA or an all-platform/default-GPU performance promise.
CPU default is unchanged. Later docs-only main commits need no redeploy.
