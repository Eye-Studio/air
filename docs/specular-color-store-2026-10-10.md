# Specular Color Store Optimization

## Implementation And Invariants
shaders/webgpu/ray-specular-transport-builder.js lighting writes only consumed
parent.leaves[i].color values instead of copying the entire 1024-byte record.
Guard isSpecular/applyReflection before reading parent. Ordinary reflections
shade leaf0; reflected water shades rayCount*2 leaves. Same specularLightLeaf,
geometry, weights, Fresnel, attenuation, compose and tile dispatch ordering.
Expand still fully overwrites parent geometry before lighting. This is a WGSL
store-ownership optimization, not a claim about physical memory bus traffic.

tests/specular-color-store.test.mjs verifies entry guards, storage ownership,
matching reference bounds and full ABI. Shared tests/helpers/ray-transport.mjs
loads this tree's registration/water/chunks for glass/direct/specular tests;
original glass/direct assertions remain. No production bootstrap refactor.

## Numerical Evidence
Main-tree selected-release fixture executed the actual generated lighting entry
with all four leaf colors NaN-poisoned after expand, unchanged original WGSL
and independent CPU oracle. RTX3060Ti/NVIDIA617.14/Vulkan: five pipelines ready,
247 cases/21 reused tiles PASS (13x19 view, 15-record scratch). Negative variant
omitting the color write fails case0 with NaN vs expected0.28500003, exit1.
Source SHA d32b43e7d82e56bd55bfc759f6a39caa71ba1d80a04e986817f3cfa1e63300b0;
lighting SHA ec7d196c4e86679132e3b7813a055e906657c34494fea75a4fff622b7b4f14f4.
Fixture tools remain main-WIP, not a standalone release command/dependency set.
Numerical fixtures do not establish browser image, native parity or FPS.

## Controlled Browser Gate
Earlier lab timings were confounded by Math.random sphere positions/materials.
Do not use them for controlled percentages, including older glass/direct runs.
engine/scene-lab-room.js optional explicit uint32 sceneSeed now scopes an LCG;
omitted seed retains original 126 random draws/distributions. Browser loopback
precision QA uses seed0x414952, fixed shader time12.5 and dt0. Normal gameplay
unchanged. Four seed tests cover geometry/material equality, distributions,
invalid seeds and guarded host wiring.

Seeded baseline app050a8947a7 reached actual front lab-back gameplay/errors[].
Same IAB16, output1280x720/pixelScale2, fixed noon. Rolling120 GPU frame17.76ms,
specular4.78ms; direct5.64/glass2.29/glossy4.52/CPU9.70. Image and AX saved as
lab-seeded-specular-baseline-20261010.png/txt in coordinator evidence directory.
Candidate appebc28bbe13 reached gameplay/errors[] in the SAME IAB16, same URL,
clock/seed/camera/output1280x720/pixelScale2. Rolling120 GPU frame15.73ms/p9516.19,
specular2.75ms/p952.95, CPU9.70. Baseline GPU17.76/p9518.15, specular4.78/p955.18.
Saved lab-seeded-specular-candidate-20261010.png/txt. Independent image sampling
of the 4px grid x460..1279/y128..719 excluding HUD:30340/30340 RGB samples exact,
zero mean/max difference. Actual images show identical suit/front/floor/sphere.
This is sampled scene agreement, not whole-frame bit equality or all-scene proof.
813 release tests/build/11-pass assembly PASS; assembly is not compilation.
Earlier Cargo Naga only covered monolithic WGSL, not staged frontend execution.

## Remaining Limits
Cold browser compilation takes minutes, unresolved. Actual front visor is gray;
black material/real character reflection/low-angle/lake views remain open.
Local measurements do not establish MacBook Air M4, 100Hz total budget,
all-scene water/geo/audio performance or native feature parity.
