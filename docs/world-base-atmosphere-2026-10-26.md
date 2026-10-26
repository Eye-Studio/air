# World Atmosphere Is Not Reflection Readiness

Previous goal continuation made actual progress with HDR frame metering.
This continuation identifies and removes a different real image discontinuity.
Whole-planet terrain/photos, native parity and performance remain open.

## Root Cause And Repair

Browser `getDispatchOrder` previously returned trace/direct/resolve/output until
ALL required reflection passes finished. Atmosphere belonged to that optional
chain. `resolveMain` only copied direct color to fxColor, so early planetary
images had no primary atmospheric segment. Later reflection publication changed
the entire atmospheric appearance, independently of exposure settings.

Native already avoided this: `ProFrameGraph::new` prepares atmosphere before
returning; its base atmosphere binding9 reads direct output. The browser now
uses the SAME shared WGSL and same resource contract:

- `rhi/webgpu-pro-pipelines.js`: worldGeometry adds atmosphere to capability-
  specific base compilation/readiness. Lab core is unchanged. Atmosphere
  compilation failure fails world readiness; it is not reported as a ready
  physically complete world. Reflection compilation reuses the same pipeline.
- Explicit `getDispatchPlan` identifies passes AND atmosphere input. Base world:
  trace/direct/atmosphere/output, binding9=litColor. Reflected chain: unchanged
  glass/specular/optional-color flow/atmosphere/output, binding9=fxTemp.
- `atmosphereDirect` bind group uses existing atmosphere layout and distinct
  fxColor output. No extra shader, texture, full-frame copy or duplicate
  atmospheric integration. `rhi/webgpu-frame-targets.js` consumes that explicit
  plan instead of inferring resource ownership from pass names.
- `getDispatchOrder` remains the order-only projection for existing diagnostics.
  Explicit midPassIds retain their existing caller-owned fxTemp semantics.
  Output-only late-raster completion never re-runs atmosphere.
- Terrain HUD reports actual atmosphere pipeline readiness plus reflection
  base/glossy/indirect compilation states, so a ready atmosphere is not confused
  with ready optional reflections. It is pipeline status, not a GPU fence.

First world frame now waits for its required atmosphere, NOT the whole reflection
chain. This may add atmosphere compilation to base startup. It does not promise
universal subsecond shaders, earlier first frame, or improved GPU frame time.

## Verification

- Full Node suite1603PASS15skip1618total. New lifecycle tests delay optional
  glass compilation and verify usable atmospheric base remains; input changes
  to fxTemp only on full readiness; atmosphere module compiled once. Failure
  and Lab omission controls pass. Existing disposal and sticky-retry fixtures
  updated for new readiness metadata, retaining their original assertions.
- Actual target-encoder tests verify base/reflected binding selection, no
  added copies, exactly one atmosphere and output-only omission.
- Production web build PASS; shader assembly PASS (not by itself GPU proof).
- Executed `cargo test --offline --manifest-path native/Cargo.toml --bin gl-native
  native_planet_atmosphere_gpu -- --ignored --nocapture`, with the existing
  native toolchain and AIR_GPU_BACKEND=vulkan: PASS1,124filtered. Actual adapter
  Vulkan NVIDIA GeForce RTX3060Ti. Test execution11.78s, test-profile build37.55s.
  This runs shared atmospheric WGSL, real surface/limb ON/OFF/thickness controls
  and inactive-optics output identity. It does NOT execute browser scheduling.
  Raw generated log: `docs/evidence/base-atmosphere-2026-10-26/vulkan.txt`.
- Ordinary browser Earth47N/10.5E/20km, same existing HTTPS/tab: captured
  atmosphere=ready while reflections=compiling/idle/idle. Later captured
  atmosphere=ready with reflections=ready/idle/idle. Actual MeterHDR0.762 in
  BOTH states (reported three-digit precision, not a pixel-equality test).
  Screenshots/state under `docs/evidence/base-atmosphere-2026-10-26/`.
  Atmosphere exists before reflected transport; no new observed console/GPU
  error. FBX SpecularFactor/>4weights warnings remain. Background1FPS is NOT
  a foreground performance result. The native window/server were not restarted.
- Ordinary Lab startup smoke check also reaches a visible textured character/
  floor and actual MeterHDR0.119, no new console errors. Lab source core omits
  the added world atmosphere compile. This is NOT a matched Lab visual or
  foreground performance acceptance; persisted camera/settings were retained.

Codex Jason01a179de-68c4-7d60-b97d-4083f80e64ef independently reviewed native
base ownership and shared invariants, source-only/no edits. Coordinator reviewed
the actual native binding and separately ran GPU acceptance above. Worker closed.
No live workers or paid retry of the previous timed-out Cursor task.

## Still Open

The inspected aerial image is STILL excessively hazy/indistinct. This repair
removes a loading/readiness discontinuity, not atmospheric calibration, detailed
imagery, whole-planet fine residency, native fine upload or FPS gates.

Next light-transport audit should use ONE solar energy convention for surfaces
and volumes, not another image-specific brightness patch. Current surface solar
gain is0.06 while atmospheric scattering uses2.20; their physical relationship
is not established by current ON/OFF tests. Lambertian BRDF includes1/pi, while
volume phase functions normalize over solid angle; see primary reference
[PBRT Lambertian reflection](https://www.pbr-book.org/3ed-2018/Reflection_Models/Lambertian_Reflection)
and [PBRT phase functions](https://www.pbr-book.org/4ed/Volume_Scattering/Phase_Functions).
Do NOT replace coefficients without deriving a common radiometric contract,
reference rays, transmittance/scatter bounds and real visual/cost controls.
Full geographic source/LOD/distribution work remains the user's priority.

## Public Delivery

Runtime0ee26c164f801a2afb0f4cf6054ff0283296196f is now PUBLIC VERIFIED.
Actions40397704923 SUCCESS: build121835040389/deploy121835580442 on fsaint-vps-2,
deploy finished2026-10-26T20:41:52Z, builtAt2026-10-26T20:40:49.214Z.
Trusted HTTPS revision/HTML/exact bundles/UI assets and pinned6photos/global
overview bytes pass; reports public-ci.json/public-release.json/public-assets.json
in the evidence directory. No deployment restart or Telegram network tests.

Actual public ordinary Earth23N/0E/20km loads global overview and Jolt mesh,
atmosphere=ready while reflections still compile, real MeterHDR1.38, NASA4/4,
observed browser errors[]. Public screenshot/state saved. It is excessively
hazy/indistinct: delivery/startup is accepted, geographic image quality/FPS is
NOT. Existing QA tab returned to public menu; no new tab/server/native restart.

This runtime release includes the prior source checkpoints, NOT the ignored
946MB fine pack. fineRelief=1 remains a locally staged opt-in. No claim that
whole-planet detailed terrain/photos or native parity are finished.
