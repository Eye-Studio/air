# Primary Sky Ownership In Dry World Pro

## Method And Invariants

The opaque direct preparation stage previously reached full primary sky,
clouds and atmospheric/terrain clipping through `getPrimarySkyColor`, even
though its ordinary surface work only loads an immutable G-buffer.

`ray-pass-manifest.js` derives one immutable gate: explicit
`worldGeometry === true && primaryWater === false`. For those profiles ONLY,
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
