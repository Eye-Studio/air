# Dense canonical terrain normal/depth comparison

Status: bounded dense coverage/normal/cohort gates PASS, not a final lit-image,
uniform5cm, ordinary-scene or FPS acceptance. Depth differences remain visible.

`tools/view-lod-dense-gpu.mjs` executes canonical terrain queries for all163840
pixels of the same512x320view, with the same4000m ray range. The canonical root
body's **terminal exhaustion return only** changes from-1to-2; all arithmetic,
branches and successful return paths remain unchanged. This distinguishes an
unresolved trace from shell/range miss. `globalReliefNormal` is the current
canonical normal source, not a raster-normal substitute. Shared storage-probe
helper owns validation scopes, readback, fence, buffers and device lifetime.

## Actual GPU result

Owned child19352 completed exit0 in17425.07ms, no timeout/kill/GPU error, on
RTX3060Ti/Dawn D3D12 driver32.0.16.2114. Host duration includes compilation and
is NOT GPU frame time. Dense comparison to the retained actual raster reports:

-130690canonical hits,33149shell/range misses,1iteration-exhausted ray.
-113471raster-covered pixels, all with canonical hits: zero canonical misses
  or exhausted rays under the raster tile.17219other canonical hits need fallback.
- Exhausted ray is pixel324,64(index33092), outside raster coverage; it must
  remain unresolved, not a claimed empty-sky/clear-planet result.
- Normal-angle difference median0.10580degrees,p950.42039,max1.47737degrees.
  Pre-analysis normal gates p95<=5degrees/max<=15degrees pass.
- Depth difference median0.125595m,p950.592712m,max4.228943m. No depth-error
  threshold was passed or inferred from the successful normal gate.
- All prior187sampled rays retain positive/miss classification; successful
  depths are bit-identical (maximum delta0), meeting the0.1mm cohort gate.
- Root field residual maximum0.04998779m; normal-length error1.285e-7;
  per-pixel write witnesses and3tail-record canaries retained.

Worst depth pixel242,92: canonical850.901672m, raster855.130615m. An independent
brute triangle query gives855.130354m (raster error0.00026150m), confirming the
4.23m discrepancy is not a large raster placement error. Canonical normal/ray
cosine0.0786925 is grazing, and the canonical root field is+0.04989624m. These
observations support grazing/tolerance sensitivity but do not prove that cause
exclusively or certify projected feature/texture error.

Canonical-normal and depth-difference PNGs were visually inspected. They are
false-colour derivatives of raw GPU data, not final lighting, atmosphere,
photographic-texture, reflection, temporal or VR image comparisons.

## Architectural consequence

Current `rhi/webgpu-frame-targets.js` calls `encodePrimarySurfaces` **after**
the trace compute pass has dispatched, before lighting. Adding the qualified
tile through that existing callback does not avoid canonical primary trace
work. No speedup is claimed from the coverage count. Any performance candidate
needs an explicit raster-first/preseed ownership path with canonical fallback
for uncovered/invalid-generation pixels and real scene-object occlusion.
The17219other canonical hits and1unresolved ray prohibit blindly replacing
the entire primary terrain query. Atmosphere/secondary-ray cost is separate
and is not solved by a primary prepass alone.

## Evidence and reproduction

Archive `docs/evidence/view-lod-dense-20261115.zip`, SHA256
`e9807b61d9c4c4458f0a562d8d1bb6faf9932b49d3aefab0f58cd9b79f69517e`, retains
owner/logs, executed source, full rays/uniforms, exact canonical/instrumented
function bodies, raw8float/pixel output, diagnostics, initial/detailed analyses
and false-colour PNGs. Original field and raster/reference outputs are reused
from pinned parent archives.25focused dense/raster/ray/LOD/projection/manual
tests pass: input/source rebuild, full raw analysis/visual texels, classification
and corruption checks, and actual selected modules through native Naga.

```text
node tools/view-lod-dense-gpu.mjs <dawn-index.js> <new-output-directory>
node tools/analyze-view-lod-dense.mjs <probe-directory> [new-analysis-directory]
node --test tests/view-lod-dense-evidence.test.mjs
```

No user tabs,root dist,4173server, physics/native host or production deployment
changed. View/source identity enforcement, final-scene image quality, projected
feature error and inclusive full-frame cost remain required before activation.
