# Primary Sky Ownership In Dry World Pro

STATUS: ordinary cold-cost acceptance FAILED. The experiment is OFF by default
and not exposed in the game UI or ordinary browser/native parameters. Do not
enable it merely because the narrow color fixture passes. Public runtime is
still7ed5a94c; this experiment was never promoted to main.

## Method And Invariants

The opaque direct preparation stage previously reached full primary sky,
clouds and atmospheric/terrain clipping through `getPrimarySkyColor`, even
though its ordinary surface work only loads an immutable G-buffer.

`ray-pass-manifest.js` derives one immutable experimental gate: explicit
`primarySkyDeferred === true && worldGeometry === true && primaryWater === false`. For those profiles ONLY,
`compactOpaqueDirectTransport` seeds zero for primary misses; the existing
terminal `atmosphereMain` reconstructs exactly the same primary sky before
`applyProEffectsAtmos`. No new stage, binding, texture, format or scratch ABI.
Secondary/reflected sky functions, monolithic and wet/default/Lab paths stay
unchanged. `getPrimarySkyColor` itself is unchanged, including clouds, solar
occlusion, atmosphere, stars and ring glow. The native exporter and browser
assembler use the same gate; browser plain-pass assembly now forwards the
existing primaryWater capability as it already did for transport graphs.

Preserve the old RGBA16F staging round-trip with `quantizeToF16` before glow;
otherwise recomputing sky at full precision changes HDR values around the
luminance threshold. Reconstruct before the waterContains branch (not inside),
then retain existing effects/medium logic. No early return that skips glow.
Custom dry-world pass lists that omit atmosphere fail explicitly. Normal base
world readiness already requires atmosphere, independently of reflections.

Module selector now recognizes the real WGSL quantizeToF16 builtin while
retaining unknown-dependency rejection. No unsafe string trimming or altered
planetary intersection, lighting, shadow, ray-step or sample-count method.

## Verification

- Dry world/point-relief directPrepare actual emitted source70015->17232chars,
  reachable functions112->19. Smaller source is NOT measured cold-start/FPS.
- Full Node2028total/2013PASS/15skip37.210s; stage ordering, capability routing,
  scene teardown admission and old default/wet/Lab contracts pass.
- Offline Cargo/generated WGSL/Naga PASS7.81s/52warnings. This validates native
  profile source, not actual native pipelines or image parity.
- Actual WebGPU fixture `tests/primary-sky-owner-gpu.html`:32controlled cases,
  all128half-float output components exactly match baseline. Actual production
  atmosphere entry/effects are used with controlled external sky/scattering,
  real RGBA16F input/output storage, sky/effects invocation counts and poisoned
  zero-sky input. Omitted reconstruction/no quantization/double effects mutants
  produce33/12/49component differences. GPU validation errors[]. This is NOT
  physical sky/cloud accuracy, full optional-chain/DOF/stereo, ordinary image,
  native GPU or performance acceptance.
- Fixture repairs before acceptance: reserved seed identifier and incorrect
  sampled-versus-storage texture declaration failed compilation; both fixed.
  The final PASS, not earlier failed attempts, is the accepted evidence.
- Reproduce: `node tools/stage-primary-sky-qa.mjs`, existing trusted HTTPS tab
  `/tests/primary-sky-owner-gpu.html`. No new server, device process or tab.

Independent Codex specialist Bacon01a17d22 reviewed the source-only ownership
transfer, flagged rounding/glow/water/Lab/custom-graph traps, changed no files,
and was closed after review. Coordinator implemented and ran all checks.

## Remaining Gates

Clean new ordinary build, actual stage compile durations, base-only AND full
optional images, scatter/cloud/glow toggles, sky silhouettes/DOF/stereo and
native Vulkan/DX12 execution remain required. A small dry directPrepare may
move compilation cost into atmosphere; do not promise lower total startup or
better frame rate without measurements. Water Prepare, solar stages and global
render cost remain open. This candidate is not the released7ed5a94c runtime.

## Actual Rejected Runtime And Safe Defaults

Clean9c8c484e build134.5s/app.18aa95f860.js, trusted local HTTPS revision/UI/
bundles PASS. Ordinary Earth/23N0E camera10000km, FOV55, geoSun1 executes the
automatic candidate from that checkpoint. Observed directPrepare31ms versus
prior86010ms, BUT atmosphere213060ms (previous40400ms). This shifts/merges the
compiler bottleneck; total cold readiness did not meet acceptance. Saved
ordinary-failed-cost image/DOM and timestamped source-labelled compile logs.
No controlled FPS improvement is established, and image still has soft detail/
visible star-like specks over the planet; geographic quality remains OPEN.

After this evidence, automatic activation was removed. Pure experimental
assembly remains for bounded future comparisons, not a user setting. Normal
browser/native profiles emit the PREVIOUS shaders again. Executed
`node tools/verify-primary-sky-defaults.mjs`:24Direct/atmosphere modules across
dry/global/wet/Lab profiles BYTE-IDENTICAL to actual7ed5a94c factories with
unchanged dependencies. Final full2013PASS/15skip/2028total39.728s, Cargo/Naga
PASS11.24s/52warnings. Clean default-restoring build follows in the handoff.

Clean default-restoring bca35c82 build127.9s/app.dbcc377369.js, built
2026-10-27T12:09:39.378Z; trusted local HTTPS revision/HTML/bundles/UI PASS.
Repeated24module byte comparison PASS. Browser left on lightweight landing
through normal menu exit; no extra server or native process. No new main push
or second deployment: public7ed5a94c remains unchanged.

Next design must split atmospheric light visibility/integration work itself
rather than copy its full reachable geometry into an already heavy module.
Preserve correct world clipping and the original shared sky formula; do not
replace terrain shadows with a sphere merely to lower a compile timer.
