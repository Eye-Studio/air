# Lake Numeric Release Candidate (2026-10-11)

## Source Boundary
Clean candidate: C:/Users/f-sai/dev/gl/.air-agents/releases/lake-numeric-20261011
branch codex/lake-numeric-release-20261011, based on public ea06dff4.
Four production changes only: engine/water/gpu-packet.js,
rhi/webgpu-scene-buffers.js, shaders/webgpu/ray-water.js,
shaders/webgpu/water-secondary-geometry.mjs.
No sampled ripple field, prepared-wave experiment, GPU character BVH,
native game changes or altered quality settings. Primary runtime/index preserved.

Version2 retains the 32-word header; slots15/19/23/27 contain bounded f64
temporal phases. Browser writes them every frame. Shared WGSL supports v1/v2;
native v1 fallback remains, but native bounded phases are NOT delivered.
Backward launch recovery uses local f32 residual/path uncertainty and validates
the entire uncertain interval against radial containment and curvature bounds.
These are precision repairs, not a new ocean/shore-breaking model.

## Evidence
Fresh candidate 922 host tests PASS, one explicit GPU skip, zero failures.
Pinned reflection emitter hashes were preserved: test projection restores only
the reviewed water kernel/phase changes before comparing the original hashes.
Assembly11 PASS, graphics-only Cargo/Naga/SPIR-V PASS with9 existing warnings.
This Cargo check excludes Jolt, so it is not production native physics parity.
Build PASS app251e06fec3/character98b0f6c9fc (dirty candidate at ea06dff4).
Cached WASM package reused; physics_wasm source unchanged versus origin/main.
npm ci reports2 high-severity dependency advisories; not silently upgraded.

tools/water-release-launch-fixture.mjs loads this candidate's actual WGSL
and launch helper.84 deep1cm cases at12.5/1000/86400s compare GPU travel
against independent f64 bisection of the authored spectrum.
RTX3060Ti/Vulkan336words exactPASS. Fabricated zero FAILword1;
legacy temporal phase FAILword112. Not a formal all-ray proof or game FPS.

Same existing IAB2/tab19 now serves this candidate at loopback4192,
The requested lake-optics-underwater route is unsupported in the public baseline
and is ignored; actual scene is ORDINARY Lake selected through its real menu.
Query retains framePerf=1&gpuPassPerf=1. This is NOT underwater evidence.
Use the supported qa=lake-underwater route AFTER ordinary all-stage acceptance.
Ordinary ALL-stage startup PASS at07:05:40.970Z, errors[]. Calm/live/thirdperson,
Jolt mesh active, FOV120/ISO100; GPU8.32ms/p958.59,CPU9.2ms/p959.61,
present10.0ms/p9510.8,n120; not a paired speedup or M4/storm acceptance.
Image lake-numeric-ordinary-all-ready-20261011.png saved in primary evidence.
Current same tab was then navigated to supported qa=lake-underwater; it is
still warming directLighting. Actual underside/all-stage image and warm timing
PENDING. Do not publish or claim complete water acceptance yet.

## Review And Open Issues
Cursor lake-optics-visible-bottom-20261011-0fff6a69 completed106.267s,
read-only/no changes/no scope violations; actual selected snapshot hashes match.
Source review confirms unresolved transport can return zero radiance.
It does NOT establish how many current pixels fail; use runtime reason maps.
No double Beer composition or inverted interface normal was identified.
Never substitute sky for an unresolved in-water ray as a cosmetic fix.

Fine ripple, ordinary underwater traversal, shore breaking/foam/spray,
native/M4/10ms/public delivery remain OPEN. Four linear waves alone do not
satisfy the requested physical storm. No public deploy for this candidate yet.
