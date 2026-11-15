# Actual-view LOD versus canonical GPU terrain queries

Status: finite field/coverage check passed; no ordinary activation or image/FPS
acceptance. A large grazing-ray depth disagreement remains explicitly visible.

`tools/helpers/view-lod-ray-fixture.mjs` rebuilds the exact retained full-RHI
packet, actual camera view and projected-error mesh.187pixel-centre rays sample
a17x11grid in the512x320 viewport. CPU brute intersections use the uploaded F32
triangles; original-scene ray origins and directions are rounded to F32. The
source field and camera/body/radius/height uniform words travel together.

The current canonical trace manifest is selected at a thin QA entry calling
`intersectGlobalReliefDistance` and `globalReliefField`; it does not replace the
terrain algorithm. The earlier archived field-only shader was already pruned
and could not supply the trace dependency: that first preflight failed before
GPU execution. Current-source WGSL,496byte uniforms, exact rays and raw outputs
are retained. Only bindings0/18and QA30/31are supplied.

## Actual GPU result

Owned child27476 completed exit0 in21655.56ms without deadline/kill/GPU errors,
RTX3060Ti/Dawn D3D12 driver32.0.16.2114. Duration includes pipeline preparation,
not frame timing. Actual and+1m field-output control ran sequentially:

- 130mesh ray hits, all with canonical positive terrain results.
- 57local mesh misses; canonical reports34misses total and23positive results
  outside the finite mesh cohort. No local miss is promoted to clear planet.
- Maximum mesh-field/local-allowance-plus1cm ratio0.60319998.
- CPU/GPU field difference maximum0.0000738921m; captured field/root outputs
  finite, write witnesses and three output-tail canaries intact.
- Maximum canonical-root field residual0.04995728m, consistent with its5cm
  termination tolerance for this bounded4000m ray range.
- Maximum canonical-vs-mesh depth difference **2.55010986m**. This is observed,
  not passed against a depth-error threshold; finite field acceptance does not
  certify a root-distance or image bound.
- Biased field control fails (ratio16.98, CPU/GPU error about1m).

Worst ray: pixel256.5,101.5; canonical681.060486m versus mesh683.610596m,
triangle11894 with local allowance0.31398164m. Mesh face/ray cosine0.0808240
shows grazing incidence; field at canonical root+0.04962158m and at mesh point
-0.13796997m. This supports grazing/tolerance sensitivity, not an exclusive cause
or a continuous projected-error proof. Do not hide the2.55m difference behind
the successful sampled field check. Negative canonical results remain ambiguous
between shell exit and step-budget termination in this uninstrumented function.

## Retained evidence

Archive `docs/evidence/view-lod-roots-20261115.zip`, SHA256
`404b6cae8bcdbda97623b1e540042d45468b75db4857b67576ba1c54358a7ea3`, retains
owner/logs, source/control WGSL, uniforms/rays, metadata, diagnostics, raw outputs
and post-run depth analysis. Field bytes are reused from the pinned full-RHI
archive rather than duplicated. Replay rebuilds actual inputs/current source,
recomputes original metrics and separately authenticates the post-run worst ray.
17focused ray/LOD/projection/manual tests pass, including both actual modules
compiled in native Naga and nonfinite/tail/over-target corruption controls.

```text
node tools/view-lod-roots-gpu.mjs <dawn-index.js> <new-output-directory>
node tools/analyze-view-lod-roots.mjs <probe-directory> <new-json-output>
node --test tests/view-lod-roots-evidence.test.mjs
```

Next verify actual-view raster depth/coverage and projected image differences,
then view/source identity enforcement and inclusive complete-frame cost. Physics,
normals, silhouette continuity, native window and browser FPS remain unqualified.
No user tabs,root dist,4173server or production deployment changed.
