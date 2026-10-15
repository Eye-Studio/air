# Line-light source, receiver and reflection radiometry

## Hard Oval Regression

The earlier correction left `if (dot(irr, irr) < 0.000001) continue` BEFORE
emission multiplication in both ray-line-lights.js and character-lit.js.
After radiance calibration289.0265, a neutral lamp's discarded boundary jumps
by about0.167 scene-linear per channel. The iso-irradiance contour therefore
appears as a hard oval on ceiling/floor and in reflected receivers. This was
visible in earlier wide QA images but incorrectly left unreported during the
source/reflection brightness check; image equality alone is not correctness.

Remove that cutoff, keeping the weak tail continuous. Visibility and lighting
were already computed before the discarded multiplication: no extra rays,
shadow samples, passes, scene objects or emitter-power changes. Shared source
also feeds native/generated reflection stages. Regression explicitly checks
both accumulation bodies and a numeric crossing of the old visible threshold.
Pinned reflection projection hashes remain original; only the exact independently
tested removed cutoff is reversed when checking unrelated byte identity.
Full1031 tests:1030PASS/0FAIL/1SKIP; build, assembly, diagnostic Cargo/Naga pass.
Actual Chrome QA2746 replaces missing2730 (inventory empty). Trusted local4196
app4c9038e9c5 required stages ready11:32:56.651Z; screenshot shows continuous
ceiling/floor tails without the hard oval, bright cores/reflections retained,
available errors empty. User moved the view, so NOT a matched before/after pixel
oracle. Primary .air-agents/lamp-cutoff-after-20261015.json/png. Full GPU frame
10.75ms median/11.34ms p95,120samples; RTX3060Ti P0/1905MHz/100%util. Similar
to earlier foreground11ms, not a measured speedup or all-angle/native/M4 proof.
Thin bright fixture sampling still aliases at half-resolution with AAOff.

## Follow-up screenshot recheck, 2026-10-15

The user still reports a darker thin source center at another gameplay angle.
Reused Chrome tab1570322724, loaded existing local app.e4e866cf21 at trusted
4196 with lab-light-radiometry/framePerf/characterGpuRefit. Source cores are
visibly white and not darker than their halo in this wide fixed view; console
errors empty and ordinary Menu exit passed. Evidence in primary workspace:
.air-agents/lamp-radiometry-recheck-20261015.png. This does NOT reproduce or
close the user's exact thin/oblique fixture view, or measure HDR radiance/FPS.
Public HTTPS content verifier confirms8b9ae7e7 includes the earlier correction.
Added an actual-source regression for equal primary/reflected emissive-hit
radiance and fixture/tube emission encoding; targeted5/5 PASS. No new shader
math, brightness boost or performance claim in this follow-up.

## Defect and change

User reported a ceiling lamp darker than adjacent light and its floor reflection.
The old line integral had inverse-length units but was multiplied by source
emission without projected emitter width or Lambert's1/pi. At radius0.025m its
near-field receiver could greatly exceed the visible source. This is upstream
of reflection/tone mapping, not a reason to darken reflections independently.

Shared ray-line-lights.js and fallback character-lit.js now use
min(2*radius*ndotl*integral/pi,1)*visibility. The finite-line integral is retained
as a bounded approximation, NOT exact finite-cylinder/rectangle solid angle.
Lambertian normalization reference:
https://www.pbr-book.org/4ed/Reflection_Models/Diffuse_Reflection
The bound applies to one lamp's diffuse contribution with reflectance<=1;
multiple emitters, ambient/specular terms and artistic character boosts remain
separate. No shadow sample count, reflection depth or new rendering pass added.

Lab authored scene-linear radiance becomes289.026524130261, calibrated from
old4*1.15*pi/(2*0.025). Both visible fixture and tube share radiance. Far-field
diffuse illumination remains unchanged algebraically; neighboring near-field
approximation is bounded. Native Lab uses f32-identical radiance and publishes
its fixture's negative-emission box material like the browser. Raster astronaut
point proxy converts radiance back to previous calibrated line strength, so its
existing lighting is not accidentally amplified72 times.

## Verification

tests/line-light-radiometry.test.mjs checks actual shader policy, one-lamp bound,
width scaling, authored fixture/tube/native agreement, far-field preservation
and evaluates the real app proxy expression. Local-only lab-light-radiometry
QA frames the closest emitter and its virtual floor reflection at once; normal
game settings are not persisted by it.

Projection tests originally failed8 pinned hashes because the shared lighting
body intentionally changed. Preserve those original hashes: tests now reverse
ONLY the exact new radiometry block/gain while checking unrelated projection
bytes; separate new tests lock the corrected physical policy.

Full997 tests:996PASS/0FAIL/1SKIP, web build/assembly/diff checks passed.
Actual cargo check --offline --manifest-path native/Cargo.toml --bin gl-native
passed including Naga on this branch. Its default features lack native-Jolt:
not a production Jolt build or native visual acceptance.

Cursor review e468f9b7 finished69.335s/exit0/nochanges/violations, snapshot
confirmed. Low test gap for the actual raster expression fixed afterward.
No other line emitters found in current scenes; shadow workload unchanged.

## Actual browser

Old QA2716 was genuinely absent from both inventories, not a compiler timeout.
Created exactly one replacement2724, leaving the user's public tab untouched.
Current loaded app968e90167b/character743392b617, trusted4196, recognized local
qa=lab-light-radiometry&framePerf=1&characterGpuRefit=1. All required stages
ready2026-10-15T00:30:02.262Z, captured errors empty. Output1280x720/internal
640x360; fixed time/camera, ray solver, full reflection/shadow chain. AA is off.
Raw primary .air-agents/line-radiometry-20261015.json/png.

Independent screenshot projection of lamp x=-10/-8/-6 at y12.2,z-16 and virtual
y=-12.2: visible source RGB peaks255; reflection peaks253-255, not brighter.
Representative source center255/255/253 vs reflection250/250/248. Display values
are clipped8-bit, not HDR energy measurement or proof for every angle. Strong
source/ceiling inversion is addressed; distant thin fixtures still alias at
this disabled-AA low internal resolution, explicitly not closed by this fix.

Captured rolling120 CPU14.90/packet0.40/GPU10.55ms with substantial scheduler
tails; not a matched performance comparison or100Hz claim. No added pass or
sample cost. Native visual, M4, all-angle/AA optical acceptance remains open.

Final browser console remained empty; ordinary Menu exit passed and the
temporary viewport override was reset. Full suite rerun:997/996PASS/0FAIL/1SKIP.

Earlier ordinary final GPU-refit Lab appa06bfba384 fully ready/errors[] and
ordinary Menu exitPASS. Actual late warm GPU7.86/p958.39 CPU6.60/p957.20,
internal640x360; one favorable view is not all-scene/M4/100Hz completion.
Keyboard-jump verification was unavailable: this browser lacks CUA and canvas
press timed out. No jump/movement acceptance inferred from that attempt.
