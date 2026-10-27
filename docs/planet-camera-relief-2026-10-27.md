# Planetary Camera And Actor Relief Interests

## Implementation

This is a bounded extension of the actual radial planetary height field, not
a floating terrain mesh. `engine/terrain/relief-interests.mjs` composes a primary
actor fine window and an independent camera fine window over the SAME global
overview. `engine/terrain/relief-camera-residency.mjs` owns camera IO/generations;
`env/browser/global-relief.mjs` supplies a separate eight-tile verified loader.
The ordinary app requests the camera field after final camera placement.

The primary CPU source, regional meshes and Jolt ownership are unchanged by a
camera move. Throughout the primary ten-degree support, including its blend
and boundaries, composed heights equal the primary field exactly. Outside,
the camera delta enters through a half-degree smoothstep moat; Euclidean
corner distance avoids a max-norm gradient discontinuity. Date wrap is shared
by CPU and WGSL. Both windows retain the real global coarse parent elsewhere.

Version2 retains the primary header/data and appends a seven-float descriptor
plus one602-square camera field. Binding18 remains the only relief binding;
no shader stage, texture, render pass or per-frame packet copy is added.
Normal reconstruction selects the fine stencil for camera detail as well as
actor detail; using only the actor window incorrectly smoothed camera normals
over roughly18km instead of1.85km at this source resolution.
RHI enabled capacity is12230524bytes. Host validation checks exact uploaded
lengths; WGSL validates against buffer CAPACITY because version1 packets can
occupy a larger reusable buffer. Disabling detail must disable BOTH windows.

Camera publication stages a separate GPU buffer and switches all existing
view bind groups transactionally. Failed commits roll back and require
explicit retry. Actor/Jolt publication installs its new primary first; camera
ownership then invalidates stale work and rebuilds against that exact payload.
There is at most one camera load, cancelled IO drains before replacement, no
automatic transfer retry storm, and menu exit disposes both owners once.

## Evidence

- Cursor core worker `relief-two-interests-core-20261027-v1-511bfe0f` completed;
  coordinator hardened packet validation and changed the moat to Euclidean.
- Codex worker Pasteur independently replaced a vacuous far-window moat test
  with overlapping/nonzero edge/corner/date-wrap controls; four tests pass.
- Full Node suite:1685passed,15skipped,1700total. The first run caught a menu
  teardown syntax error and stale single-window capacity assertion; both were
  corrected and the full suite rerun successfully.
- Camera owner tests exercise protected actor packets, no repeated uploads,
  return to primary, serial cancellation, actor replacement, bounded transfer
  and GPU failures, rollback and disposal.
- Actual WebGPU fixture:48sites each for overlap and far camera/Alps+Andes,
  sampled heights, radial intersections, detail/global reverse controls,
  real scene-buffer stage/commit/rollback/retirement pass. Maximum sampled
  CPU/GPU height error0.026275m. Raw UI evidence is in
  `docs/evidence/relief-camera-2026-10-27/gpu-{overlap,far}.txt`.
- The far test also compares actor and camera normals to the CPU fine
  finite-difference stencil: maximum normal-vector error0.000182.
- Pass assembly passes. Offline Cargo check passes active Naga/profile WGSL
  validation; this is NOT native runtime geography parity.
- Dirty local production build passes149.4s, app.fa7551180b.js. This build has
  predecessor68af4c33 metadata plus local changes, not a new public revision.

## Open Gates

Clean candidate378fe90c built133.6s/app.827a07fa7d.js,
builtAt2026-10-27T01:29:22.932Z. Trusted local HTTPS exact revision/UI/bundles,
all7photo level indexes/nine samples and ETOPO manifest/eight samples pass.
The subsequent source QA overlay is additive and must not be mistaken for a
new clean production build. No new local server or native window was started.

Independent Cursor worker `relief-oblique-gpu-20261027-v1-fc4f31ee` completed
210.457s/exit0. Reviewed fixture `tests/global-relief-oblique-gpu.html` compares
81actualGPU oblique rays (Andes200km/70degree VFOV) to f64 bracketed roots.
All hit; maximum distance error0.714887m, normal-vector error0.0000772.
Evidence `gpu-oblique.txt`. This narrows the peripheral-artifact investigation;
it does NOT prove arbitrary grazing rays, secondary-light visibility or the
full rendered image. The worker's single-window CPU normal stencil was
corrected to use the coarse grid for its actual no-camera control.
That control also passes81GPU rays (maxray0.632244m), recorded in
`gpu-oblique-single.txt`. Latest full suite including the independent HTTP
compression-verifier fix is1687passed/15skipped/1702total.

The ordinary actor-Alps/camera-Andes scene DID start: actor37/8 and Jolt
2391.4m/waits0 stayed resident while camera21/24 and NASA z6/4photos became
ready; atmosphere ready, browser errors empty. Actual screenshot and HUD are
`ordinary-andes.png`/`ordinary-andes.txt` beside the GPU evidence. Image shows
mountains/photos but has black peripheral artifacts and coarse/soft detail.
Cold actual stages included directPrepare39s, atmosphere27s and directLighting
12s; automated RAF remained about1Hz, GPU median68-70ms with reflections still
compiling. This is NOT visual/foreground-performance acceptance. The later
camera-normal stencil correction passed the GPU oracle; ordinary image after
that correction remains unverified. Defaults remain explicitly gated by globalRelief=1 and
fineRelief=1 until ordinary acceptance; this does NOT yet satisfy the user's
request for geography in every normal planet view. Polar fine topology,
screen-footprint/oblique/multi-interest LOD, orbit/native consumers, default
activation and publication remain open. The global overview and source packs
cover the planet, but two fine windows are not an unlimited visible-planet
detail solution. All original goal gates remain active.

Reproduce GPU checks with the existing trusted HTTPS server after
`node tools/stage-relief-qa.mjs`:

```text
/tests/global-relief-gpu.html?fine=alps&interests=overlap&transaction=1
/tests/global-relief-gpu.html?fine=alps&interests=far&transaction=1
```

Ordinary renderer (not the precision QA scene):

```text
/ground/?scene=earth&globalRelief=1&fineRelief=1&spawnLat=46.5&spawnLon=9.5&geoLat=-32.6&geoLon=-70&geoHeight=200000&geoSun=1&framePerf=1&gpuPassPerf=1
```
