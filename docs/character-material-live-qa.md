# Live Front Material Diagnostics

## Source And Contract
env/browser/app.js setupPrecisionQAMaterialDebugSwitcher creates a loopback-only
panel on lab-back, lab-albedo, lab-visor-mask and lab-normal-view QA routes.
All four use the actual front camera. The URL initializes shaded=false,
albedo=true, mask='visor-mask' or normals='normal-view'. Buttons update this
same existing raster uniform contract on subsequent frames, with aria-pressed
and a visible status. No navigation, rebuild, camera/pose/seed/time changes.
Ordinary/public/rear and other QA routes cannot create the panel.

Cursor job character-live-material-qa-20261010-v1-96c41504 terminated at181.188s
without a final report (exit1, four scoped files, no violations). No paid retry.
Coordinator reviewed the actual diff rather than accepting worker completion.
Worker tests failed: Location.href is unforgeable, and VM objects have different
prototypes. Integrated tests use real JSDOM controls, navigation-denying VM
globals, stable actual DOM URL and exact primitive mode assertions. No disabled
assertions or fake success; navigation-related jsdomError must be empty.

## Verification
tests/character-material-qa-panel.test.mjs has three behavioral/wiring tests:
all four URL defaults/live clicks/status/aria-pressed; denied nonQA/rear/other
routes; guarded lighting and setup wiring. Camera and old material contracts
remain: main11focused tests PASS, release4panel/camera tests PASS.
Build app6fdee22a0f/character6a82b09488, basee34cb74 with local changes.
Live app6fdee22a0f witnesses in SAME IAB16 on4185: authored albedo shows a
black visor, mask matches it, but normal-view has almost zero red/green on
visible front anatomy and shaded visor is gray. Errors[]. Saved
character-live-{albedo,mask,normals,shaded-before}-20261010 images in main
.air-agents/evidence. These are NOT exterior acceptance: investigation found
the QA look-at basis is mirrored (right=forward cross up, det=-1), unlike
ordinary camera bases (det=+1). CW therefore exposes the wrong shell in QA.

Candidate fixes all four QA look-at assignments to right=up cross forward,
up=forward cross right, and puts front material views on positive actor facing.
Benchmark geometry/camera changed: do not compare these new frame times to
the old mirrored fixture as an optimization speedup. Old seeded sparse-store
A/B remains an equal-configuration comparison but not exterior acceptance.
Synthetic projection tests do not independently prove authored GPU culling.
Read-only Codex Einstein the 3rd confirmed this limitation and the actual
WebGPU signed-area convention; closed without edits/runtime claims.

A temporary ccw experiment appb1c865f6a6 reached gameplay: normal diagnostic
became yellow (outward red/green), but showed actual rear anatomy instead of
the old through-shell chest/visor. Saved character-mirrored-ccw-experiment-
20261010.png. This confirms the wrong shell in the mirrored camera, NOT a
reason to change ordinary camera culling. Both source and built candidate
app56ed7061a2 restore cw and use corrected QA cameras. SAME IAB16 reloaded
once, phase4/24 textures; no duplicate tab or native restart.
No material shader/atlas/F0 changes. Actual corrected-camera runtime completed:
app56ed7061a2 SAME IAB16/front albedo black visor, matching mask, outward
yellow body/near-white visor normal diagnostic, Shaded black visor with highlight.
Saved character-correct-camera-{albedo,mask,normals,shaded}-20261010.png and
shaded.txt. Errors[]. Full transport groups rolling GPU15.86/p9516.32ms,
CPU9.80/p9510.70 at1280x720/pixelScale2. Not optimization speedup/M4/100Hz.
This certifies the fixed QA fixture only: ordinary gameplay/lake low-angle
inside-out report and real reflected-hit transport remain OPEN.
Release821tests PASS; main21focused PASS.

## Eye Light Coordinates
engine/character/math.js characterLightingForView subtracts each view's eye
offset from positional local lamps, just as motion-history subtracts it from
the model. App renderOrigin is the world camera position; mono view.camPos=0,
so this candidate cannot explain mono shading and must not be claimed as such.
Stereo offsets previously shifted the model but not lamps. Preserve sun/world
axes, exposure, maps, input immutability and separate eye state.
tests/character-view-lighting.test.mjs four PASS include real pose generation,
rebasing and preservation. Native character_frame.rs already adds renderOrigin
minus camera.pos to local lamps; no native change or restart is needed.

## Public Reflection Startup Gate
Published e34cb74 ordinary public lab reached actual glass/specular/glossy/
indirect/atmosphere execution; final pipeline log ready atmosphere at
2026-10-10T01:46:53.016Z, errors[]. Saved public-e34cb74-full-reflections-
20261010.png/txt shows rear opaque suit/floor/reflections. Rolling GPU14.94/
p9515.40ms, glass2.29/specular3.15/glossy4.52, CPU10.20. These are UNMATCHED
ordinary settings/time/random-scene observations, not controlled speedup/M4.
Earlier default5.11GPU observation was BEFORE optional reflection activation,
not the cost of all enabled effects. Do not use it as full-engine performance.
