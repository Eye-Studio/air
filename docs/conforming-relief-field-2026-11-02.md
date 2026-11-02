# Joined Local Geometry / Canonical GPU Field

## Distinct Gate

Previous5444a1f7 checked actual raster output against CPU canonical heights and
packed triangles. This gate evaluates the CURRENT shared `globalReliefField`
directly at every joined vertex and every16th triangle centroid in those two
local patches. It is not an unchanged rerun of the old curved-cover root gate.
No whole-world/root/HDR/frame acceptance is implied.

`tools/conforming-relief-field-fixture.mjs` reuses the real mesh fixture and
authenticated CPU-authored packet32168675. `global-relief.js` is byte-identical
to accepted release2fa452b6 (`git diff` empty). Its entire current module is
generated, then the existing dependency selector keeps the field closure.
The actual shared shell helper is supplied for pre-prune dependency validation;
it is unreachable and removed, not a stub substituting game behavior.

GPU positions are packed mesh-local f32. Point descriptors are regenerated using
the existing `relief.gpuPacket(radius,{bodyCenter,renderOrigin})` contract with
the common f64 mesh anchor as render origin. Camera position/body center are
local uniform values; radius and camera altitude remain separate. No planet-size
position is rounded before subtracting the mesh origin. CPU references use the
SAME packed positions reconstructed in f64, not the ideal geographic source knot.

The shader reports field, radial altitude, point height/weight and completion
markers. Canonical mode must differ from the CPU reference by<=0.02m at EVERY
point. Parent-only mode is a discriminating negative control, requiring>=32
violations PER case. An omitted dispatch first proves all output words remain
independently poisoned NaNs. Shader/input/fixture digests, source identity,
disposal, validation scopes and exact per-row markers are mandatory.

## Actual WebGPU Execution

Existing Chrome3/userQA tab1570324723, existing HTTPS4173. Creation490.8ms for
this FIELD PROBE only, not production shader startup. GPU_COMPLETE/disposed,
validation errors0. No dispatch timing or FPS was measured.

| Case | Points | Field Difference Max, m | Canonical Failures | Parent-Only Failures |
| --- | ---: | ---: | ---: | ---: |
| Point two-axis fade |3835|0.002930060|0|3835|
| Interior source knots |1538|0.001955113|0|1538|

All4790 mesh vertices and583 sampled centroids execute. This is sampled geometry
correspondence, not a uniform GPU floating error certificate. The unchanged
0.02m gate is not a promise that every GPU point meets the CPU mesh's0.005m
position budget, despite these actual observed differences staying below3mm.
The raw shader outputs include both modes, not only a summary or claimed hash.
Exact served inputs, uniforms, rebased packets, WGSL, page, screenshot and final
analysis are archived under `docs/evidence/conforming-relief-field-2026-11-02/`.
No asset download, recook, new server/tab/window or native process was started.

Independent Euler review found nonfinite CPU references and sparse JS arrays
could fail open in the analyzer. Fixed own-data/dense/finite validation before
comparison;14 regressions cover those gaps plus provenance, markers, exact
shape, fixed inclusive tolerance and per-case discriminating controls. Actual
saved GPU output was reanalyzed after the fix, without an unchanged GPU rerun.
Final full suite3527tests:3469PASS,58skip,0fail in41.174s. No application build,
Cargo or production transport compilation was attempted. Same browser tab was
returned to the working local GROUND menu after resource disposal.

## Reproduce

```text
node tools/conforming-relief-field-fixture.mjs stage ../single-point-cohorts-main <existing-server>/dist/tests/conforming-field-20261102
node tools/conforming-relief-field-fixture.mjs analyze ../single-point-cohorts-main docs/evidence/conforming-relief-field-2026-11-02/raw.json
node --test tests/conforming-relief-field-analysis.test.mjs
```

Use the existing page's Run button for actual GPU work. CLI analysis alone is
not execution. The fixture uses authored local cameras and source, NOT actual
captured game rays or packet13691c. The browser adapter vendor was not recorded.

## Still Open

No default/RHI/native/game integration or deploy. GPU canonical ray roots,
grazing visibility/normals, global/polar/camera-moat support and512-chunk world
LOD admission remain open. Next implement bounded visible-world ownership with
complete fallback, then compare the real Earth frame/image and wholeGPU cost.
Do not deploy an isolated local patch as the planet or call this an FPS fix.
