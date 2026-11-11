# Rocket Horizon-Sun Cost

The old noon-only QA did not cover the severe reported workload. A completed
real-data production-RHI capture now reproduces330.039296ms GPU frames at the
same512x320 render size, with the Sun at the local horizon. Of this,
326.959104ms belongs to atmosphere. This establishes a concrete severe workload,
not proof of the user's unknown exact settings or a completed performance fix.

## Capture

Selected runtime52cc1c2e5/docs successor5e5feb23b; RTX3060Ti/DawnD3D12;
camera1.7m over resident terrain, actual v4 actor/camera fields unchanged.
Sun azimuth is fixed and elevations10/0/-5deg are tested in ground/horizon/sky
camera directions. Twenty frames/state exclude4warm and retain16measured,
in addition to the original40frame/view noon controls. Actual rigid Rocket,
textures, shadows3/Smart requested and completed reflection pipelines remain.
No astronaut, smoke, dynamic exposure feedback, ordinary host streaming or RAF.
No allocations/image uploads occur in measured frames.

| Sun Elevation | Ground GPU | Horizon GPU | Sky GPU |
| --- | --- | --- | --- |
| +10deg | 28.377088ms | 22.282240ms | 5.242880ms |
| 0deg | 330.039296ms | 200.278016ms | 30.932992ms |
| -5deg | 24.182784ms | 24.903680ms | 12.517376ms |

At0deg the ground atmosphere pass alone is326.959104ms; horizon atmosphere
164.495360ms plus Direct28.835840ms. Changing only Sun elevation therefore
exposes a much larger traversal cost than zenith inputs. These are sequential
workload observations, not a candidate speedup or controlled cold-cache claim.

`opticalDepthToSun` casts a real body/relief visibility ray from each of12
atmosphere sample positions. Grazing rays have long maximum-height-shell
intervals and conservative global bounds. They are spatially different queries,
not all camera constants that may simply be replaced by one answer. Texture
delivery is already complete during this measured slowdown.

Owner26892 terminal0/no deadline342.926568s, no GPU/texture errors. Initial
owner19668 failed on repeated wx creation of sun-sweep-progress.json after
completed GPU work; its partial data are retained as failed, never accepted as
the complete solar series. Fixed harness writes unique sun-state-N files.
The trusted Windows CA is used; no browser tab, TLS or protection setting changed.

## Reproduction And Evidence

Set NODE_USE_SYSTEM_CA=1 and AIR_ROCKET_NEAR_GROUND/AIR_ROCKET_SUN_SWEEP/
AIR_ROCKET_UI_LIGHTING/AIR_ROCKET_CAMERA_RESIDENCY/AIR_ROCKET_VIEW_SWEEP=1.
Run tools/rocket-rhi-frame-gpu.mjs with Dawn module, a fresh output directory,
the selected renderer checkout and the existing trusted HTTPS4173 origin.
`tools/rocket-sun-elevation-evidence.mjs` validates actual readiness, solar basis,
camera/data markers, samples, pass timings, images and measured resource churn.
`tests/rocket-sun-elevation-capture.test.mjs` retains raw expected330ms and rejects
changed Sun/pose/readiness/output/samples and a failed owner. Eight focused
input/archive tests passed; this is not a new full root suite or browser check.

`docs/evidence/rocket-near-ground-sun-20261111/` pins both failed-progress and
canonical captures, all source hashes, raw fields and lossless images. Archive
14080687bytes, SHA256fe4ce2648c9cc7e4744b7d23155e4a5f70967e45c6d78c2827efc986024f043b;
its two exact parent archives are named in the manifest. No unchanged retry.

## Candidate Status

The isolated point-pair actor-local-domain candidate uses the existing local
derivative/reach certificate where the camera delta is exactly zero across the
actor rectangle. Field, masks, physical budgets, bindings and geometry stay
unchanged. Independent source review found no new moat/blend/overrelaxation
counterexample, conditional on the existing rounded reach certificate. This is
not a new general floating-point proof.

Initial GPUowner28888 stopped before frames because strict parent-ERP source
authorization rejected the changed function; failed source/test data retained.
Reviewed canonical/directional pins were added explicitly, no generic bypass.
Full candidate suite3633total/3601PASS/32skip/0FAIL62.755s, including enabled
Naga validation; assemblyPASS. Additional3focused tests check unchanged old
source, zero-mask local rectangles and exact v1/v3 outputs/rejected guard drift.
Full-RHI owner21748 terminal0/no deadline406.411601s, no GPU errors. Candidate
is REJECTED:0deg ground376.569856ms versus330.039296ms (+14.1%);0deg horizon
219.414528vs200.278016ms (+9.6%). Sunset ground improves24.182784->5.505024ms,
but that does not waive the severe target regression. All four horizon images
differ (4227/6304/7350/5569pixels, max8bit deltas102/154/103/69); other eight
final frames are exact. Geometry/inputs are identical; changed numerical root
results require a stronger reference, not new visual tolerances or repinning.
No runtime promotion/FPS fix. No unchanged rerun.

Candidate archive `docs/evidence/point-pair-actor-local-20261111/` retains both
failed-policy and completed-rejected cases, strict source identities and raw
data.14067746bytes, SHA2561cff99eb1c8987c954d9c75c4414b5ef923f38728cc22e23b97826aa2dd354f6.
`tools/compare-rocket-sun-captures.mjs` checks exact physical settings and full
field bytes before comparing12final frames and sequential medians; both image
and cost gates fail. These sequential ratios are not an ABBA stationarity proof.

Next qualify a view-local low-frequency atmosphere transport field/froxel or
reduced-resolution integration with depth-aware composition, retaining actual
DEM occlusion and explicit image-error/domain/history gates. This changes the
sampling architecture, not atmospheric density or direct-surface shadow quality.
Existing static/cascaded maps cover supplied rigid geometry only and must NOT
be relabeled as a terrain-Sun visibility solution. Alternatively accelerate
actual grazing queries with a new qualified hierarchy. Do not retry the same local-domain patch or hide this solar workload
behind noon-only inputs. All GPU/test handles are terminal and workers closed.
The separate zero-camera-sky admission draft is NOT included in this candidate.
