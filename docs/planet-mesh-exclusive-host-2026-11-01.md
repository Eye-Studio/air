# Exclusive Planet Mesh Host And Actual Frame Cost

Research successor to 59e72c29, default OFF. This is not production Earth FPS
acceptance, native parity, or completion of the original goal.

## Implementation

- `rhi/webgpu-pro-pipelines.js` forwards immutable `planetMeshExclusive` to all
  transport shader builders. True requires aggregate mesh, global relief,
  world geometry and the full source contract. It does not compile a mandatory
  canonical fallback bank. Omitted/false preserve prior generated source.
- `rhi/planet-mesh-frame-admission.mjs` preflights every actual view before an
  encoder opens: valid generation, finite coordinates, positive distinct aligned
  headers, and stable terrain buffer identity. Uniform encoding and submission
  recheck identity/generation; there is no missing-mesh-as-planet-miss dispatch.
- `env/browser/presenter.js` returns an explicit deferred frame before uploads
  if admission fails. The app discards rigid staging and resets correspondence,
  camera/motion history, accumulation and timing without committing that frame.
- RHI interpolation requires a prior real frame. Re-admission resets exposure
  and temporal weights. Character-refit encoder discard and queue submission
  failure abort admission so the next frame can recover.
- Browser selection remains loopback Earth only, with explicit `framePerf=1`,
  `planetMesh=1`, `planetMeshExclusive=1`. No public/default/native selection.

## Actual Browser Evidence

Reused Chrome 3/tab1570325110 and the existing HTTPS4173 server. No extra
server, native app or tab. Current-source QA uses minification, not production
obfuscation. Exact initial and burst served fixtures are retained in
`docs/evidence/planet-mesh-exclusive-host-2026-11-01/`.

Initial source bundle4d6b6dc81f rendered actual Earth with atmosphere and requested
specular reflection pipelines ready. Observed Solar creation4442ms is an
uncontrolled-cache observation, NOT a startup improvement claim. A later cached
14ms creation is likewise NOT a speedup. The prior authenticated5613.7ms result
still FAILS its unchanged5000ms gate. Initial close/obstructed character view
and geographic night image are not accepted ordinary image quality.

Burst source app c51ba7a91a77a11fb27ce4b6a9dfbe762b55bd90f449bd1f34bed0992f947eec
includes admission abort recovery. A strictly explicit loopback manual diagnostic
runs the existing render chain one submitted/fenced frame at a time, bounded240
frames. Ordinary game scene is NOT replaced by the precision fixture; it does
not force reflection warmup or change quality settings. Readiness guards reject
missing mesh or pending/error requested reflection preparation. Burst UI is
removed with scene ownership. Test coverage includes non-mesh precision behavior.

Actual240 submitted frames, internal788x559, RTX3060Ti, lat23/lon0.05/height10km,
Sun85deg/azimuth135/intensity36, atmosphere100%, clouds off, free camera, no
character raster views. Mesh source1/cook1 remained active. Requested specular
ready; glossy/indirect idle, not all optional effects enabled. Last120 timed
samples: whole GPU median10.289152ms/p9510.878976ms; primary1.376256ms,
direct1.966080ms, specular1.572864ms, atmosphere4.653056ms. CPU median2.5ms.
This proves bounded real-frame cost for THIS pose/configuration, NOT 100FPS,
foreground pacing, all views, moving gameplay, equivalence to the old renderer,
or public speedup. `workloadCertified:false` is preserved; selection stability
does not track all textures/rigid buffers. No repeat for better warm timing.

Before/after burst, automated RAF runs around1Hz and GPU P8/low clocks; rolling
GPU values around90ms are not a comparable steady-throughput workload. The
single nvidia-smi sample at20:18:54 local showedP8/405MHz/util5%/28.62W, AFTER
the burst; it does not establish clocks during its timed samples.

Sun28 restored after timing. At lat23/lon0.05, global sun direction has negative
dot with radial up (Air +X90E/+Ynorth/+ZGreenwich), so this pose is on the night
side; do not diagnose black image as source failure without a local solar check.
Camera moved to lat23/lon135/height1km to exercise another geographic region:
mesh LOD changed to cook2, but point source HTTP502 prevented detail publication.
NASA parent imagery became ready4/4 and prior source remained active. This is
NOT a passing camera point-source runtime transition. Error/DOM retained.
Third-person checkbox and Sun28 restored; exited to menu to retire the scene.
Actual terminal log: release lease1/device1, cache17 entries/pending0. Saved
`menu-console.json` and `menu-view.png`.

## Verification And Next Gate

Initial full3374:3342PASS/32skip/0fail,91.50s, precedes burst policy/tests.
After burst edits full3376:3342PASS/32skip/2fail,49.69s. Failures were the old
outward-cost mock wait (100 setImmediate turns versus real crypto IO) and the
actual Jolt point-source10s deadline under full parallel load. Isolated unchanged
eight cases PASS,38.88s. Both failed logs retained; do not call first full green.
Final `node --test --test-concurrency=4 tests/*.test.mjs`:3376 tests,3344PASS,
32skip,0fail,96.74s. Shader assembly PASS (not pipeline validation). Production
build PASS116.2s, app9acfd55028/character360a7b0d99, revision59e72c29 plus
local changes. This obfuscated artifact was NOT the executed minified QA app.
No test deadline was enlarged to hide a production failure. No Cargo/native
game run in this milestone.

Workers Banach (pipeline forwarding/tests), Lagrange (VM fixture scope repair),
Mencius (manual burst readiness behavior) completed and closed. Coordinator owns
frame admission, browser evidence and integration. Cursor executor breaker still
applies; no paid retry merely to meet the assignment ratio.

Next: matched old/new source geometry/HDR and whole-frame comparison, actual
ground character/moving/stereo behavior, successful geographic source transition
and cancellation, coarse-cover quality and CPU preparation budget, then clean
native/public promotion. Do not repeat unchanged startup/component experiments.
