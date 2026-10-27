# Resolved Primary Atmospheric Segment

## Contract And Implementation

`ray-effects-atmos-entry.js:atmosphereMain` loads the nearest primary G-buffer
hit, reconstructs the same pinhole ray from `uCamPos`, and passes `hit.t`.
Only this entry opts into `applyProEffectsAtmos(..., true)`. The generic
`ray-pro-effects.js` caller passes false; monolithic DOF, sky and glass/secondary
paths retain the original body-clipped atmospheric API. Ring hits and submerged
cameras retain their existing exclusions. No quality toggle or resource change.

`ray-atmosphere.js` has one integration body, `integrateAtmosphereSegment`:
the original wrapper enables its view-body query, while
`integrateAtmosphereToResolvedSurface` uses the already resolved positive
endpoint and skips that redundant query. Empty atmospheric intervals return
before any view-body query. All12 solar visibility queries,12view samples,
4sun-density samples, phase/extinction/source equations and cloud composition
remain intact. Do not advertise elimination of solar shadow tests or a LUT.

This matters for relief because a body query can run the bounded height-field
root solver plus local terrain search. It saves ONE view-body query per
eligible primary pixel, not all atmospheric body queries. No measured GPU
speedup, foreground FPS or faster shader compilation is established here.

## Evidence

- `tests/atmosphere-segment.test.mjs` executes the actual WGSL segment-range
  body as scalar JS: known/unknown endpoints, body clipping, atmosphere miss,
  disabled atmosphere, and early empty-interval exit. Primary-only routing is
  checked against actual entry sources.
- `tests/atmosphere-segment-gpu.html`:12actual shared-WGSL cases against an
  analytic homogeneous slab on existing Chrome/RTX3060Ti/local trusted HTTPS.
  Nine equivalent cases are bit-identical. Resolved view-query count0 versus
  legacy1; nonempty solar-query counts12in BOTH. Solar occlusion retained.
  Unknown/aggregate-distance controls deliberately differ: applying the fast
  contract to these would be wrong. Geometry/density are controlled stubs;
  this is not a whole-planet or full-frame oracle.
  Raw `docs/evidence/atmosphere-segment-2026-10-27/gpu.txt`;
  WGSL SHA1a3751502310b6923482c54c01620eaa0a63bdae14053d33a527007c2a0150e3.
- Full Node1698PASS/15skip/1713total,34.45s. Offline native Cargo/Naga PASS8.99s;
  default pass assembly PASS. Native window remains on its old binary.
- Historical solar/emitter hashes remain UNCHANGED. The oracle helper reverses
  only exact checked query wrappers/branch, reconstitutes the prior solar
  function and validates its original SHA. Bounds/source/duplicate mutation
  negatives remain visible. The initial two stale hash-fixture failures were
  corrected with this checked reversal, not repinned away.

## Independent Review And Scope

Cursor job `atmosphere-known-segment-review-20261027-v1-4f6e1604` COMPLETED,
101.573s, exit0, no edits/violations. Its returned workspace/HEAD match candidate
a3e367cd. It confirmed the primary-only route and identified DOF origin and
aggregate glass-distance counterexamples, which remain on the conservative
path. Review did not run a browser/build and is not performance acceptance.
No automatic paid retry or additional browser/server was started.

Geospatial skill entry is now a concise invariant/router, with its full dated
chronology preserved in `docs/geospatial-skill-history-2026-10-27.md`.
Permanent global asset packs and all original goal gates remain intact.

Clean5143b24b release build PASS134.3s, app.3f93bc7fed.js,
builtAt03:08:25.733Z; exact trusted local HTTPS/UI/bundles verified. Native
production WorldDry atmosphere control runs pass on actual RTX3060Ti Vulkan
(14.66s) and DX12(68.35s), surface/limb/off/thickness/replay witnesses; excerpts
in the evidence folder's native.txt. These are13x9controlled inputs, not native
global fine terrain or whole-frame FPS.

Ordinary clean Earth (actor46.5N/9.5E, camera32.6S/70W/200km/day) renders Andes
and NASA4of4, actorJolt2391.4m/no waits and separate camera21/24; atmosphere
ready/reflections ready at final capture. Current-build errors[]; ordinary.png/
ordinary.txt/errors.json saved. No black peripheral fragments observed. Image
remains soft, not fine-source/overall visual quality acceptance.

Foreground performance remains a separate acceptance gate. Main/public remain75e6bb67 until promoted;
this candidate does not close fine poles, detailed imagery, native, lighting,
startup/FPS, water, rocket, XR or any other original goal requirement.
