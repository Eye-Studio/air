# Selected LOD With The Published Canonical Bound

## Follow-Up: Captured Rays Classified

The24-ray next action below is now complete. Reused the exact staged canonical
packet/world/witness WGSL, checked their SHA-256 identities again in the browser,
and dispatched ONLY the24 saved rays, without repeating the image frames.
`tools/stage-lod-mask-witness-qa.mjs` and `tests/lod-mask-witness-gpu.html` retain
reproduction. Result: all24 canonical misses are193queries/192loop exhaustion;
all24 have positive field13.44--14.82m at selected hit and negative field
-117.78 to-212.91m5km farther on the SAME GPU field. Errors0, every output and
readback poisoned/completion checked, resources/device destroyed. Tracked
projection: `docs/evidence/lod-mask-witness-gpu-20261104.json`.

These24 mismatches must not be repaired by forcing selected geometry to repeat
canonical false misses. The remaining20mask pixels have not been classified.
This is actual GPU work-exhaustion evidence, not an independent CPU root oracle
or universal fix. The separate ROI normal/grazing failure remains unchanged.
NEXT improve root/source-domain bounds or ownership with a conservative shared
contract, while preserving valid hits and avoiding a blanket loop-budget raise.
Retaining a fine patch's worst slope over unrelated parent terrain is a source
design target, not an accepted implementation or measured speedup. Do not rerun
these unchanged24rays or sevenimages until a material implementation delta.

## Material Delta

The earlier image gate used canonical packet7360b98e with the old bound.
This branch carries the published73860c6d fine-bound formula verbatim while
retaining research source snapshots. Its actual packet hash is2b58599e,
verified again after the browser fetch and before GPU upload. Global helper
code differs from main only in its comment. Sampling/heights remain unchanged.
The four WGSL program hashes are EXACTLY the earlier image gate's hashes.
This is a changed source baseline, not another shader-split/name experiment.

The staging tool no longer patches a scalar for a header-only experiment or
expects old false misses. Historical four rays must now hit without exhaustion
using the actual published source formula and unchanged192step budget.

## Oracle Repairs

Independent bounded Codex review found three concrete observation gaps.
`tests/helpers/relief-lod-image-metrics.mjs` now additionally measures selected
coverage over canonical HIT pixels in the ROI, preventing sky dilution.
Composed fallback comparisons require explicit raw selected records; raw ROI
unsupported/exhausted and mask counts are retained. ROI exhaustion rejects.
`validateLodReshadeGeometry` requires exact ROI, distance, status and fallback
channels before canonical-normal reshading can be compared. RGB/normal values
may differ, but geometry cannot silently change. Existing quality thresholds
are unchanged; intentional unsupported fallback outside ROI remains explicit.
The worker owned only the metric module and its tests; coordinator wired the
HTML/stager and executed GPU validation.18focused metric tests pass, including
99sky+1fallback-hit, hidden exhaustion, outside-ROI fallback and poisoned stores.

## Actual GPU Result

Existing Chrome tab and trusted local HTTPS4173, fixture
`fine-lod-fixed-bound-guarded-20261104`:7frames at480x270,3images each.
All buffers validated, geometry channels equal before reshading, errors0.
Actual comparison canvases were inspected. Recorded report projection and24
captured L1 mismatch pixels are in
`docs/evidence/selected-lod-fixed-bound-gpu-20261104.json`.

- Canonical-normal policy passes five front views, 100% selected terrain-hit
  coverage, no fallback and zero mask differences. Three L1 views have
  RGB RMSE .000418--.000469, normal P95 .0832--.0885 degrees.
- L0 limb now PASSES: previous26mask differences become0, all50ROI terrain
  hits selected directly, RGB RMSE .00001147. Four historical false misses
  remain recovered in169/169/169/170queries.
- L1 limb remains REJECTED:44whole-image mask differences (formerly70),
  zero ROI mask differences, all50ROI hits selected, but canonical-normal
  P95=10.60775 degrees exceeds5. Its RGB/maximum-color gates pass.
- First24 captured mask disagreements are outside fine ROI, canonical miss
  versus selected hit. Do NOT attribute these automatically to decimation,
  classify all44 as canonical exhaustion without instrumentation, or force
  selected results to reproduce a possibly false miss. This is unresolved.
- Decimated normals still fail all three front-L1 maximum-color gates.
  Preserve source normals; that alone does not solve grazing-angle geometry.

## Scope And Next Action

Existing source/packet/fine subsets18pass; normal/trace/old metric subset27pass;
expanded independent metric suite18pass. No new full suite, ordinary app build,
native runtime or matched frame/FPS measurement. Tiny diagnostic preparation
times are not production shader startup evidence. Full original goal ACTIVE.

Next distinguish the captured outside-ROI hit disagreements with the actual
canonical loop/exhaustion and same-field probes, without rerunning unchanged
seven-frame images. Separately constrain selected geometry by view/ray grazing
domain and normal-quality needs; a fixed center distance and preserved normal
source do not establish whole-frustum quality. No threshold loosening, hardcoded
frame-name selection, extra root budget or public/default L1 admission.
