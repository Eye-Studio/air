# Planet View-Directed Residency

## Diagnosis And Implementation

The ordinary browser previously requested fine terrain and satellite imagery
at the camera's geographic subpoint, irrespective of its viewing direction.
At 200 km altitude an oblique view can look hundreds of kilometres away while
loading photographic tiles under the camera. This is distinct from source
resolution: the permanent NASA BMNG source is about 500 m and ETOPO detail is
60 arcseconds, not street-level data.

`engine/world.js:surfaceViewInterest` provides a shared, host-independent
residency hint from the nearest forward intersection with the reference body.
It supports spherical and WGS84 addressing, subtracts the f64 body center
before tracing, normalizes the direction, and returns the slant range.
`env/browser/app.js` uses one result for camera fine-relief requests and photo
window/height-LOD selection. Actor/Jolt residency remains independent.

This analytic reference-body hit is ONLY an IO hint. It does not replace the
actual height field, ray geometry, normal, shadow, collision or surface datum.
Sky-facing/missing rays and cameras at/below the reference datum retain the
camera-subpoint fallback, rather than requesting the far hemisphere. Existing
bounded loaders, cancellation, GPU publication and global parent stay intact.
No shader/pass/binding or per-frame network request is introduced.

## Evidence And Limits

`tests/planet-view-interest.test.mjs` checks nadir, an independently specified
oblique ground target (which the previous subpoint policy fails), dateline,
poles, WGS84, sky/inside fallback, invalid directions, and translation to 1e12.
Build and actual changed-runtime acceptance are recorded separately below.
Full Node suite passed1718/15skip/1733total in35.309s; the subsequently added
independent WGS84 target case passed with all six focused tests. No WGSL or
native source was changed; these host tests do not prove native consumption.

Before this edit, ordinary local Earth at actor Alps46.5/9.5 and camera
Andes-32.6/-70 reached NASA4/4 at both 200 km (z6) and 10 km (z7), plus
camera-relief21/24 and Jolt2391.4m. The actual 10 km image is very soft despite
DOF being OFF. This is not accepted near-ground quality. The 500 m source is
insufficient for fine ground detail; no claim that this addressing fix creates
finer photography. The browser RAF remains about1Hz and measurements are not
a controlled foreground FPS result.

The hint targets the center ray, not the whole view footprint. Relief can
shift the true visible point, mountain silhouettes can be above the reference
limb, and the existing single photo atlas/two fine interests cannot supply
uniform high detail over an unlimited visible hemisphere. Those remain open,
along with finer source mosaics and native consumers. Full original goal is
active; no planetary-completion claim.

Cursor review planet-detail-review-20261027-v1-a69b41b7 ran181.121s and timed
out with no report or source changes. No findings are attributed to that job
and no paid retry was started. Coordinator diagnosed/implemented this change.
