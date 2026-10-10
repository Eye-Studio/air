# Character Reflection Viewport

## Observed Defect
Ordinary Lab stereo app56ed7061a2 in SAME IAB16 shows a neighboring astronaut
inside each visor. The raster reflection approximation projects into eye-local
UVs but samples the whole scene-copy texture, allowing the other eye/previous
eye composition to leak. Saved ordinary-lab-stereo-before-20261010.png/txt in
main .air-agents/evidence. Actual default live animation, FOV55/aperture15%,
stereo20%, output1280x720/pixelScale2; no QA/frozen pose or hidden mutations.
All glass/specular/glossy/indirect/atmosphere groups reached ready. Source
diagnosis is distinct from the separate missing true reflected-hit transport.

## Shared Method
rhi/character-pass.js packs viewport origin into existing coverageParams.yz
(Float32 offsets117/118), resets them on every draw and keeps the512-byte ABI.
motionParams.xy remains eye viewport extent. shaders/webgpu/character.js
characterReflectionFramebufferUv maps projected eye UV into framebuffer pixels
then divides by sceneColor dimensions. Clamping to half-texel-inset eye bounds
prevents linear filtering from borrowing a neighbor. Native current mono
packing zero-initializes these fields and already sets112/113 to resolution.
No scene/Fresnel/material/color/geometry replacement. The projected12cm
screen-color reflection remains approximate and does not become a ray trace.

## Verification And Limits
tests/character-vertex-staging.test.mjs captures actual production uniform
writes for an offset view, then verifies mono clears previous origin.
tests/character-reflection-viewport.test.mjs checks assembled shared shader,
caller/half-texel isolation and unchanged ABI; source tests are not GPU output.
Release822tests/build/11pass assembly PASS. Main9focused PASS includes native
shader-source equality. Release Cargo check PASS validates ray.wgsl only;
it is NOT new character shader or native runtime acceptance.
Candidate app02ad3a8be7 FAILED actual character pipeline compilation: helper
parameter `target` is WGSL-reserved. Build/assembly missed it. Sources now use
`textureSize`; main tools/validate-character-shader.mjs runs the actual assembled
surface through the existing Naga/SPIR-V validator, with a deliberately
reserved-keyword negative control. Both compiler gates PASS (5915 SPIR-V words);
this is not GPU execution. Corrected release app403afbac7d builds and two
focused viewport/staging tests PASS. SAME IAB16 intentionally reloaded after
the confirmed pipeline failure; core passes still compiling, no stereo image
acceptance yet. Old app02ad console entries are not new app403 errors.

Keep ordinary Lake/M4/native gates open. No paid repeat of Cursor timed-out
ordinary-camera review and no release before candidate image acceptance.

Corrected403 reached ordinary gameplay, errors[] for this revision. Saved
character-viewport-startup-403-20261010.png/txt in main evidence. Core-only
GPU5.05/p955.37ms, CPU10.20/p9510.50; glassExpand still compiling. Not
stereo/full-engine proof.

Continuation: ordinary stereo20%, FOV55, aperture15%, actual front camera
shows no neighboring astronaut in either black visor. Saved in main evidence:
ordinary-lab-stereo-candidate-core-20261010.png/txt. Still core-only;822 tests
and11 assembly checks pass again; release tool also passes Naga/SPIR-V plus
negative control using the explicit existing validator path.
Menu inspection then reentered Lab and unintentionally reset compilation:
env/browser/scene-menu.js pickScene/returnToMenu both location.reload().
Do not use menu navigation to preserve live compilation. New Lab startup is
the same403 source and tab, not a new candidate; full stereo remains open.

Independent read-only Codex Bohr the3rd review completed, no concrete findings
in viewport packing/helper/tests/compiler control. Main native zero-initialized
117/118 and resolution112/113 remain compatible; native implementation absent
from isolated release is not native parity. Reviewer ran2focused tests, not GPU
or compiler. Coordinator ran compiler with explicit existing executable path;
the default .air-agents validator executable is not a shipped artifact.
Agent CLOSED. Candidate cold compile observed specularLighting70.806s,
glossyExpand39.251s/glossyLighting68.932s. Cold compile is not frame time.

## Full Local Runtime Acceptance
Same403/IAB16 ordinary Lab reached ALL glass/specular/glossy/indirect/atmosphere
groups ready (last atmosphere02:54:04.857Z). Stereo20/FOV55/aperture15 actual
front visor no other-eye astronaut, opaque exterior body; errors[]. Saved
ordinary-lab-stereo-candidate-full-20261010.png/txt in main evidence. Rolling120
GPU13.04/p9513.43 CPU12.05/p9517.10ms, output1280x720/pixelScale2. GPU group
medians direct2.49/glass2.29/specular2.82/glossy4.52ms. Not causal speedup/M4.
Stereo-off then actual low-angle mouse view confirms outward belt/fastener,
neck/helmet rim, no reversed anatomy; saved mono-candidate-low-full PNG/text.
GPU11.47/p9511.80 CPU10.10/p9510.60 after fresh120sample window. Extreme
pitch hits near torso clipping; do not count that unreadable view as acceptance.
This accepts the scoped viewport correction and ordinary Lab regression only;
Lake inside-out/M4/native/full reflected-hit transport remain open.
