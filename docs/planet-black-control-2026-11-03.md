# Black canonical Earth control

Follow-up to c2239d572. Private source QA, not deployed/public runtime.
Previous black image must NOT be attributed solely to mesh seed admission.

## Actual control

Reused Chrome3/tab1570324723 and existing HTTPS4173 staged app2b20faf994.
Removed planetPrimary and planetInterpolation from the query, entered Earth,
then selected Free view exactly as the seed run. No seed status or seed GPU pass
exists in this control. Canonical core became ready; the image again became
black and HDR meter reached0.000100. Thus seed use is NOT necessary for this
observed failure. Same application/source, not an independent main comparison.
Record: docs/evidence/planet-black-control-2026-11-03/without-seed.{txt,png}.

Observed original controls: Sun enabled, elevation28, azimuth135, intensity36;
atmosphere/adaptive atmosphere enabled100%, clouds disabled, ambient off.
Temporary uniform ambient restored a flat brown material signal and HDR0.00672.
This distinguishes a recoverable material/output signal from zero scene lighting;
it does NOT establish a correct surface, normal or sun visibility. Ambient was
returned off. Temporary global Sun elevation0/azimuth90 yielded HDR0.000158,
then original28/135 restored. No artificial ambient/default change retained.

Final captured asynchronous pass labels include aerial-field-produce100.86ms,
resolve16.84ms; timings are unpaired, overlap different publication stages and
RAF near1000ms. Do NOT claim causal FPS regression or improvement from them.

## Source review

Independent Codex Kepler inspected seed/canonical shader code read-only. No
uninitialized GravityBodyHit field, metric-unit or normal-space mismatch found.
Separate unresolved correctness risk: raster t is accepted directly without
canonical field residual/root refinement. A point below canonical terrain may
self-occlude in opticalDepthToSun; control above does not exclude that additional
seed-specific artifact. Require GPU seed/canonical t, field and sun-depth data
before accepting geometric authority. Do not add a blind normal/light bias.

## Daylight discriminant completed

Same existing tab started deterministic control with geoLat0/geoLon0.05,
geoHeight4000, geoSun1 and transmissionCameraQA1. Existing geographic camera
UI permits changing camera height without recompiling. This is a camera-only
diagnostic (not actor placement/collision fix). Canonical core completed and
gave a blue ocean image/HDR0.0731 at0/.05. Moving through that UI to23/0 at4000m
gave brown desert imagery/HDR0.375 with ambient still OFF; no seed active.
The original scene default is23/0 (engine/scene.js). At its observed UTC23:57,
global Sun elevation28/azimuth135 points below the local horizon: local up is
approximately(0,sin23,cos23); sun dot up is negative. With ambient off the black
night view is not evidence of an output regression. Previous blanket attribution
of that image to a rendering failure is superseded. Geometric authority still
needs its separate daytime seed/canonical gate; daylight is not a seed test.
Evidence: daylight.{txt,png} in the same directory. No matched FPS claim.

New camera interest0/.05 requested an unprepared point tile and got HTTP502;
base parent rendering continued. UI subsequently returned to original23/0.
This probe does NOT establish global streaming reliability or detail quality.
Existing tab returned to menu, no live scene or own background test process.

NEXT use a fixed DAYLIGHT pose for seed-versus-canonical image/HDR/cost, then
bounded current-view reuse. Do not bypass the unresolved canonical-field/root
agreement by assuming finite raster t is exact, or add fake ambient to a night
view solely to make a benchmark screenshot bright.
Do not repeat the already completed no-seed black control or uniform-ambient
experiment. No code, shader or default changes, new process/window, native run,
asset acquisition, public deployment or full-goal acceptance in this probe.
