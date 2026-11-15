# Actual-view LOD raster placement

Status: sampled raster-vs-triangle placement PASS; canonical surface/image/FPS
acceptance remains open. Ordinary scene/publication status is unchanged.

`tools/view-lod-raster-gpu.mjs` uses the same actual512x320view and13678triangle
projected LOD as the canonical-ray fixture. Original local F64 positions feed
the existing paired `createRebasedStaticSurface`, with planetary ray-plane depth.
The actual shared rigid-primary shader renders metric depth/normals into MRTs;
there is no alternative geometry renderer. A1pixel neutral material is only a
required binding for this depth test, not a final imagery/material comparison.

## Actual result

Owned child19320 completed exit0 in1759.575ms, no deadline/kill/GPU errors,
RTX3060Ti/Dawn D3D12 driver32.0.16.2114. Process time is not GPU frame time.
At the same187sampled pixel centres:

-130brute triangle hits and57misses match actual unshifted raster coverage.
- Maximum raster-vs-F32triangle-ray distance difference0.000244140625m;
  unchanged2mm gate passes (this is NOT the canonical scalar distance gate).
-1m shifted-up control:130baseline hits retained, two additional edge samples
  become covered; minimum baseline depth change1.962265m/max12.371216m.
- Full readback contains113471covered pixels of163840; decoded normals remain
  finite/unit length. This count is not a dense CPU coverage/shape oracle.

The first run's checker incorrectly required the intentionally shifted control
to retain all baseline misses, so it exited1 after both GPU readbacks. A1m move
can legitimately cover an edge pixel. The checker was corrected only for the
control: unshifted coverage and2mm admission are unchanged. Control still must
retain at least90%of baseline hits and every retained baseline depth changes
by more than0.5m. The complete fixed-check run above retains full GPU error and
fenced cleanup checks; it is not an engine precision fix or tolerance relaxation.

`normal-coverage.png` is a CPU-generated false-colour view of raw GPU normals
and uncovered pixels, visually inspected. It shows the finite tile's actual
screen coverage, not a final lit scene, global horizon, or canonical image match.
Source input arrays, frame and rays are rebuilt in tests; both controls are
replayed, every visualized texel is checked and corruption tests reject lost
coverage/NaN.21focused raster/ray/LOD/projection/manual tests pass, including
actual raster/canonical/control WGSL through native Naga.

## Evidence and next gate

Archive `docs/evidence/view-lod-raster-20261115.zip`, SHA256
`9363148c15a6b63be3bea7ee2210b5053f855bb88cf1bf60135312cc19c86b2b`, retains
owner/logs, raster source, original geometry, camera/rays/metadata, two full raw
normal-depth images, report and post-run visualization/analysis. It reuses
authenticated canonical-input archives through the current fixture.

```text
node tools/view-lod-raster-gpu.mjs <dawn-index.js> <new-output-directory>
node tools/analyze-view-lod-raster.mjs <probe-directory>
node --test tests/view-lod-raster-evidence.test.mjs
```

The2.550m grazing canonical-vs-mesh depth difference from the previous ray test
is still open: this run isolates raster placement at0.244mm and does not solve
that discrepancy. Next actual projected canonical image/depth coverage, view
and source identity enforcement, then full-frame cost and ordinary scene
integration. No physics/planet-clear/native-window/FPS claim or deployment.
