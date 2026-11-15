# Adaptive paired ray-plane depth

Status: qualified sampled depth gate, OFF in ordinary runtime. No FPS claim.

`rhi/rebased-static-surface.mjs` now forwards explicit boolean `planetMaterial`
and `rayPlaneDepth` capabilities to the existing rigid-primary factory. Defaults
remain false; ray-plane without planetary material rejects before allocation.
The shared shader method is unchanged from the earlier base-terrain experiment
in `primary-ray-plane-depth-2026-11-13.md`. It reconstructs a pixel-centre ray
and intersects the rasterized derivative plane instead of taking the length of
the subpixel-interpolated position. The paired owner still uploads one geometry
snapshot for raster and BVH, with the same fence/disposal contract.

## Actual GPU result

Owned child19560 completed exit0 in2511.20ms without timeout or kill errors.
Dawn D3D12 driver32.0.16.2114 rendered the same8625vertex/16974triangle adaptive
packed-v4 fixture as the rejected interpolated-depth run:

- All4225pixels and query rays hit; unchanged2mm gate passes.
- Raster-vs-brute maximum0.00011538201670191484m (previous2.985mm).
- Raster-vs-GPU-query maximum0.000152587890625m.
- GPU-query-vs-brute maximum0.00008204795500432738m, max89nodes.
- One-metre shifted control minimum error0.9998992012847623m; detected.
- Query tail canaries and write witnesses retained; final device error check passed.

Process duration is not frame timing. This is one top-down viewport, not grazing,
near-plane, multi-tile, canonical first-root/normal, authored-patch/physics,
native-window or full-scene performance acceptance. `scalarReplacementCertified`
remains false. Do not activate a local tile as a full planetary shadow authority.
Next: generation-owned preparation/publication and full-frame cost, preserving
canonical fallback outside qualified tile coverage. Previous rejected raster
archive remains unchanged and still fails its original gate.

## Evidence

Archive `docs/evidence/adaptive-relief-ray-plane-20261115.zip`, SHA256
`3ba2cf6412137665a267291983b8a12d611e196a7676229cf9e9e25e0424654e`, retains
owner/logs, exact current shared raster WGSL, query predicate, geometry packet,
positions/indices, camera/rays and raw raster/query output. Replay rebuilds
inputs, authenticates shader source, recomputes distances and tests corruption.
27focused adaptive-raster, ray-plane, paired-owner and public-manual tests pass.

```text
node tools/adaptive-relief-raster-gpu.mjs <dawn-index.js> <new-output> parent ray-plane
node --test tests/adaptive-relief-ray-plane-evidence.test.mjs
```

The fourth argument is the explicit depth mode; `parent` selects the bounded
owner path, not direct child execution. No browser tab or production build changed.
