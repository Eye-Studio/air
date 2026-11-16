# Frustum Terrain Depth Versus Surface Residual

Status: attribution from existing primary captures plus a new field-only GPU
probe. No mesh, root solver, error limit, host policy or ordinary renderer changed.

## Finding

The archived frustum mesh differs from scalar primary depth by up to1.0737915m.
Raw depth difference is not automatically a height error: the worst pixel225,89
has absolute ray/normal cosine.06628. CPU F64 reconstructed-ray evaluation gives
scalar residual+.048856m and mesh-.019007m; this is attribution, NOT GPU proof.
Independent Codex source audit confirmed the scalar root accepts EITHER sign
within `abs(F)<=max(.05,abs(t)*1e-6)` before sign-crossing interpolation, whereas
mesh vertices targetF=0. It is a tolerance band, NOT a fixed+.05m isosurface.
Sources: global-relief.js::intersectGlobalReliefDistance and
engine/world/packed-relief-tile-sampler.mjs. The two methods structurally target
the same composed surface; CPU F64 and GPU F32 remain distinct implementations.

## Actual GPU Residuals

`tools/frustum-depth-residual-gpu.mjs` evaluates the EXACT archived canonical
GPU field at BOTH archived primary depths using archived proCameraRay/proScreenUv
and frame/field bytes. No root solver is rerun or rewritten. All113,473changed
pixels sampled; scalar maximum absolute residual.04998779296875m, mesh maximum
.04632568359375m. Neither exceeds the EXISTING5cm surface band. Shifting mesh
depth by1m changes all113,473control outputs. All values finite, no diagnostics
or GPU errors. Child18828 exits0 in2.203s whole process, NOT frame time.

This directly qualifies those sampled GPU surface residuals, not all continuous
triangle points, other views, first-root equivalence or physics. It does NOT
erase the1.0738m depth difference or make it safe to waive arbitrary depth gates.
Raw depth equality to an approximate scalar stopping point alone is insufficient
to diagnose a wrong mesh. Both original geometry targets stay unchanged.

## Evidence / Next Gate

`tools/analyze-frustum-depth-residual.mjs` authenticates inherited primary
archives and retains CPU attribution in docs/evidence/frustum-depth-residual-20261116.json.
GPU archive docs/evidence/frustum-depth-residual-gpu-20261116.zip SHA256
`3d2b49293671de8dd51601e59d94b17cfa88ec94cf60e56af9ec523ded6663e6` retains
exact selected WGSL, inputs, outputs, frame, field, pins and terminal owner.
Replay verifies every input pixel/depth against the parent capture and recomputes
all residual maxima/controls. No performance claim follows from this small probe.

Next inspect source/view-owned publication and full-RHI lit image/occlusion/cost,
retaining scalar secondary/atmosphere queries. Continuous surface/first-root
coverage remains open. Do not repeat cosine rejection, cache sweeps, unchanged
primary captures or rejected pair-v3 branch compilations.
