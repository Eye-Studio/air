# Character Raster Conditioning And Nsight Preflight

## Progress And Decision

Previous turn was progress: retained raw vertices isolated downstream routing.
This successor uses those inputs offline, without another GPU draw/cost trial.
It explains a subset of the image differences by a concrete quantization model;
canonical/world/default/FPS acceptance remains FAILED or OPEN as previously.

`tools/character-raster-conditioning.mjs` projects original CPU and readback GPU
vertices, enumerates candidate triangles at the 26 failed geometry pixels and
compares perspective-interpolated normals/ray distance. It evaluates continuous
screen positions and explicit rounding to 1/256 pixel. No shader math or oracle
inputs are changed. It does not implement hardware clipping, culling, fixed-point
edge rules, FMA behavior or definitive primitive/depth arbitration. Candidate fit
is a diagnostic hypothesis, not proof of actual GPU triangle ownership.

`tools/inspect-character-raster-conditioning.mjs` first verifies the retained V5
report SHA, regenerates authored inputs and verifies input SHA, then runs all
three existing integrity analyzers before diagnosis. The final reproducible
result is `docs/evidence/character-raster-conditioning-final-20261105.json`.

Fourteen of 26 failed pixels fit the same triangle with 8-bit screen rounding
and combined CPU/GPU normal/distance residual below 3e-6. This explanatory fit
threshold does NOT replace any original acceptance tolerance. These triangles
have minimum screen altitudes .09335 to .17612 pixels. For mono idle pixel67,88,
triangle46878 predicts distance delta .000191805 m versus recorded .000191927 m;
normal delta .001818905 versus .001818753. Each arm's normal residual is <3e-7.
This reproduces the large discrepancy without assuming a different primitive.

Twelve pixels remain unresolved. Best candidate pre-normalization normal lengths
range .99215 to .99997, so cancellation is not supported by those fits; candidate
identity is not hardware-confirmed. Independent read-only character review also
identified conventional depth precision as a possible competing-primitive cause
(near .01/far100, depth32float at4m gives ~95um per depth ULP), not confirmed by
the present tool. Pro hit normals are geometric: normal-map derivatives cannot
directly explain their errors. Do not tune near planes or round the CPU oracle
to make this fixture pass. Full-world Specular timing has not been explained.

## Nsight: New Concrete Boundary

Nsight CLI reports 2026.3.1.0 build38722833. First output-directory preflight
failed before launching anything and was corrected. Attempt to attach to existing
GROUND PID12132 then returned Cannot find process; the OS confirmed the same
process/window242943882 remained alive/responding. NVIDIA documents that an
application needs to be launched through Nsight before attachment:
https://docs.nvidia.com/nsight-graphics/UserGuide/troubleshooting.html

A distinct bounded no-window replay was then launched THROUGH Nsight:
`specular-replay.exe ground-specular-frame-217.airspc vulkan`, using existing
captured WGSL/resources. The CLI discovered it, connected and began GPU Trace.
GPU frequencies were explicitly `unaltered`; driver cache recompilation was
disabled for this diagnostic launch; one submit/500ms/30s timeout limits applied.
Actual error: `GPU Performance Counters unavailable. Please enable access to GPU
performance counters.` No trace/export files were produced. The replay and ngfx
processes terminated; original native game, server and browser were untouched.

Counters permissions were NOT changed. A specific temporary-access approval was
requested asynchronously, with restore of the original setting required. No
response was present when this receipt was written. Do not repeat attach or
launch on the unchanged permission state, call it a valid hardware profile,
weaken security or confuse this with the known Vulkan/browser460word difference.
Raw command outputs are retained in evidence text files.

## Verification And Next

`node --test --test-concurrency=2 tests/character-raster-conditioning.test.mjs
tests/character-raster-conditioning-evidence.test.mjs
tests/character-raster-pair-evidence.test.mjs`: six PASS, zero failures, 6.642s.
Tests cover perspective interpolation/winding, thin-triangle amplification,
degeneracy/nonfinite/quantization rejection, stereo projection and exact saved
diagnosis. No production/native/browser modules changed; no fresh full suite,
build, shader compilation, game image/FPS or deployment claim this turn.

Next useful hardware action requires the pending counter-access decision, not
another unchanged shader rewrite. Twelve geometry pixels can be examined from
saved data if needed; do not turn them into an endless timing-retry prerequisite.
Keep ordinary Earth performance/NVIDIA startup and full goal scope OPEN.
