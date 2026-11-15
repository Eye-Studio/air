# Uploaded Adaptive Mesh Versus GPU Relief Field

`tools/adaptive-relief-field-gpu.mjs` evaluates the unchanged canonical v4
GPU field on points constructed from the actual uploaded F32 triangle packet.
It is a new shape/field gate, not another mesh-versus-itself intersection test.
The original packed uniform and terrain bytes come from the authenticated
composed-field capture; no source heights, field formula or tolerances change.

For each of16974triangles, three barycentric offset holdouts are evaluated at
-10cm/on-surface/+10cm along tile up:152766actualF32 input positions. The CPU
reference evaluates those SAME rounded input positions. Vertex/triangle CPU
model accuracy and input-rounding loss are therefore not conflated.

Predeclared gates: max on-mesh absolute GPU field <=5cm, CPU/GPU difference
<=1cm, all below/above controls have the correct sign. This is finite sampling,
not a continuous geometric-distance bound or first-root theorem. Explicit
patch/body replacement ownership is outside this global-relief field test.

## Actual GPU Result

Owned D3D12/RTX3060Ti child22224 exit0/2509.5515ms, no deadline/kill failure,
errors or shader diagnostics. Driver32.0.16.2114.

- Max on-mesh GPU field .04473876953125m.
- Max CPU/GPU field difference .000291813630611m.
- All50922below and50922above samples have the expected sign.
- Both passes preserve the three output-tail canaries and write/input echoes.
- The output-bias +1m control fails: max on-mesh1.04031m and no below controls.

The process duration includes CPU preparation/compilation/transfers and is NOT
GPU shader time, frame time or FPS. No ordinary renderer, native window,
physical contacts, source publication or full-world coverage was changed.
replacementAccepted remains false. Raster placement, continuous/intermediate
coverage, first roots/normals and inclusive frame cost still require acceptance.

## Retained Evidence

Archive `evidence/adaptive-relief-field-20261115.zip`,3890535bytes,
SHA256 `29b9839b5cb019a1a12031550436fb93044eccb74df4defe0bd5b5c8c89ff2ad`.
Stores exact executed field/control WGSL, uniform, all input points/raw outputs,
metadata, diagnostics, report and terminal owner. The original field bytes reuse
the existing parent archive and SHA77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945.

Tests rebuild every input point and source, independently recompute results,
reject NaN/tail corruption/over-target values/forged summaries, and validate both
executed modules in native Naga. Current selected field-function identity is
separately checked by packed-relief-surface tests.51focused tests pass; no new
browser navigation, native GPU test, root-dist rebuild or production deployment.

Reproduce: `node --test tests/adaptive-relief-field-evidence.test.mjs`.
Do not rerun unchanged merely to seek different timings. Next actual raster
placement/coverage and source-generation ownership, not unconditional activation.
