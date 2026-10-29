# Spatial Atmosphere Workgroup Candidate

## Purpose And Scope

Existing four-ray cooperative atmosphere is a CLOSED rejected frame-time trial
(61.5ms versus55.9ms). This is a distinct scheduling candidate, not a repeat:
transpose the local sample/ray axes and widen from4to16rays. Neighboring GPU
lanes then trace nearby screen pixels at the same quadrature sample index,
rather than different heights along one pixel's ray. No new approximation,
sample reduction, terrain shortcut, resource binding or full-frame scratch.

The original whole goal remains active. This is local diagnostic admission,
not a demo performance fix or production promotion until full-game gates pass.

## Source And Invariants

- `tools/candidates/atmosphere-spatial-layout.mjs` transforms only the existing
  canonical cooperative composite's layout owners. Optical/geometry helpers
  and ordered12sample reduction remain byte-identical. It rejects changed
  layout anchors and repeated transformation. Ordinary source is unchanged.
- Local sample index moves fromXtoY; ray index moves fromYtoX. Workgroup16x16
  has256invocations. Paths/body/sun arrays hold16rays; sample array holds192
 48Boptics records. Total declared workgroup storage9472B, below16KiB.
- Dispatch and compositor slot ownership both use16rays. The original two
  unconditional barriers, partial-group guards, biased roots, current four
  solar samples, final pre-effects F16 rounding and HDR compositor are retained.
- Browser `spatialAtmosphere=1` requires loopback fixed QA, framePerf=1,
  cooperativeAtmosphere=1 and an explicitly dry world. The module loads only
  after admission; a closed scene cannot publish RHI after that await.
- RHI/pipeline/manifest/frame targets propagate one explicit boolean and reject
  incompatible topology or a missing layout owner. Only clear cooperative
  atmosphere uses the new dispatch. Cloud legacy compositor remains unchanged.
  Defaults are false, not a new visible graphics setting. Public selection
  cannot activate this diagnostic. Native runtime scheduling is not wired yet.

## Evidence So Far

One bounded Cursor worker timed out181.365s with two allowed draft files and no
scope violations. It did NOT finish acceptance. Coordinator reviewed, repaired
overbroad residual-source assertions and an invalid dispatch-limit test, then
ran the focused checks. No paid retry. Tests include all unchanged functions,
odd-size index coverage, strict admission, dispatch ownership and actual Naga.
Ten focused tests passed with native/target/debug/wgsl-validate.exe.
Full Node suite after host wiring:2356PASS/28skip/2384total,0fail,51.538s.
Two extraction-only fixtures were updated for the new boolean/statement boundary;
their actual menu-close and relief-admission assertions remain in force.
Build passed120.1s: revision3ca4878da495572493c92ac80aa0319bd62935ce,
app.6ba093c5e3.js, dirty=true because unrelated preserved WIP remains. This is
not a clean release artifact. Public96812632 is unchanged.

Real GPU composite test:27cases/108exact half-float components, differences
[0,0,21,8,54,6,3], errors[]. Original and spatial results agree; five negative
controls detect lost sky, rounding, effects, biased camera query and disabled
clipping. External geometry/stars are controlled, NOT actual scene acceptance.
Raw `evidence/atmosphere-spatial-layout-2026-10-29/composite-pass.json`.

Actual complete clear dry-world atmospheric shader with global relief compiled
in17776.2ms, semantic21.7ms, errors[]. Source71383bytes/SHA256
55b5a9b4990d63b8431ee10552adc9ee451da8f0c3201a938b1c8484c34df48d;
exact staged modules/layouts retained with production-compile.json/fixture.json.
This is NOT a matched compile speedup against another pass or old cached build.
No FPS improvement follows from compilation or small numerical fixtures.

## Reproduce And Remaining Gates

```powershell
$env:AIR_WGSL_VALIDATOR='native/target/debug/wgsl-validate.exe'
node --test tests/atmosphere-spatial-layout.test.mjs tests/atmosphere-spatial-host.test.mjs
node tools/stage-atmosphere-spatial-qa.mjs
```

Use existing HTTPS4173/tab only. Standalone
`/tests/atmosphere-composite-gpu.html?layout=spatial` and
`/tests/atmosphere-spatial-compile.html` do not start another server.
Actual game URL adds `qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuStagePerf=direct&cooperativeAtmosphere=1&spatialAtmosphere=1&gpuBurst=1&gpuBurstStart=manual`.
Retain full demanded readiness, viewport/settings/data/clock/image/errors and
total GPU time against the root-reuse baseline, not only the cheap prepare.
This candidate is NOT accepted for ordinary/public/native use until that gate.

## Terminal Game Result: No Demo Promotion

The full game run completed on the above local bundle,1577x1221, same fixed
view/four prepared WorldCover layers/GLO30/Jolt and demanded atmosphere and
reflection readiness. Manual240submitted frames/120retained GPU samples:
total46.03904ms/p9548.56873; prepare0.131072ms, atmosphere26.771456ms,
trace7.04512ms, solar visibility2.4576ms, no timestamp truncation. First immediate
clock sample wasP0/1890/7001; the later clocks.txt already returnedP5. Do not
claim sustained clocks or foreground FPS from this bounded test.

It did not beat the last accepted root-reuse reference42.467328ms. That older
artifact is NOT a matched new A/B pair, so do not claim an exact universal
regression percentage. There is no demonstrated total-frame win to justify
demo promotion or an expensive reverse run. Spatial16 is CLOSED for demo
promotion; do not repeat this same run. The old unchanged cooperative4trial
also remains closed. Faster preparation alone is not the acceptance criterion.

Static decoded JPEG ROI(0,180,850,860) has2193000identical RGB channels against
the accepted root-reuse capture. This is limited historical/static evidence,
not full HDR or whole-scene visual proof. No current-bundle GPU errors were
logged; the only error in the raw tab history was the earlier missing QA-module
setup failure. Normal menu exit succeeded and browser returned to clean public
GROUND menu. All game compilers/builds/test jobs in this checkpoint are terminal.
Public96812632 is unchanged; no native runtime or main deployment occurred.

Run the staging command AFTER a normal build: the classic-script app bundle
does not package this optional dynamic import. A first game boot lacked the
QA module and failed before RHI creation; stage/reload corrected the fixture
setup, not a shader problem. Do not conflate that failed setup with compiler
timing or restart the subsequent live compiler. The module is intentionally
not a public ordinary dependency.
