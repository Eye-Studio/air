# Reproducible Lake Atmosphere Profiles

Selected private worktree only; source, build and fixed night startup checks
passed. Matched expensive-frame reproduction is pending, not a performance fix.

## Method

`env/browser/lake-qa.mjs:createLakeQaAtmosphereProfile` uses the validated
authored orthonormal water frame. The eye is two metres above the mean water
plane; the aim is one lake radius along local south at the same height.
The sun is local east/up at 45, -1 or -18 degrees for day, sunset or night.
This avoids confusing world-Y elevation with elevation above the planet.

`env/browser/app.js:setupPrecisionQA` converts that unit solar direction to
the existing global elevation/azimuth representation, including sky rotation.
Only loopback `qa=lake-surface` accepts `qaAtmosphere=day-horizon`,
`sunset-horizon` or `night-horizon`. Default QA/game behavior is unchanged;
the existing frozen date, waves, scene and quality settings remain in effect.

Example local diagnostic route:
`http://127.0.0.1:4188/?qa=lake-surface&qaAtmosphere=night-horizon&characterGpuRefit=1&framePerf=1&gpuPassPerf=1`.
Record actual bundles, all group readiness, errors, resolution and med/p95 GPU
timestamps before comparing. Fresh runtime loading can take minutes; never
restart merely because one observation times out.

## Evidence And Limits

- Focused four tests verify both world-Y and rotated planet frames, exact
  horizon, unit solar direction, elevation and local-only browser wiring.
- Full suite 972 passed; production build passed, app7845f04dca and
  character76544c8341 from dirty private0d7e495f.
- Cursor audit8a68dde8 completed in83.515 seconds with no source edits.
  Its proposed finite-hit reuse is NOT accepted: the existing body query uses
  a biased origin and primary rays may have lens offsets. Removing it is not
  established as image-equivalent.
- Atmosphere cost is distributed: ray-sky and ray-ambient call the integrator
  in lighting/reflection paths as well as the explicit atmosphere pass.
  `pro-atmosphere` alone is not total atmospheric GPU cost.
- UI exploration on the old bundle produced8.39-11.47ms total GPU frames and
  0.20-0.59ms atmosphere for different camera angles. Not matched A/B and not
  a reproduction of the prior5-8ms expensive atmosphere case.
- No shader/sample/quality changes, M4 measurement, public deployment or
  performance gain is claimed. Fixed night startup passed in existing IAB2/tab19
  on4188: all groups ready16:58:43.646Z, errors empty, actual new bundles above.
  GPU full-frame med8.65/p958.85ms,n120; direct3.67ms, atmosphere0.26ms.
  A later screenshot sample p959.04ms. Night image shows dark terrain/suit and
  stars. Evidence primary ignored `.air-agents/evidence/atmosphere-horizon-20261010`
  night.png/night.json. Output1280x720; adapter/internal resolution not rechecked.
  This still does NOT reproduce prior5-8ms expensive atmosphere. Day/sunset,
  matched before/after, M4 and native acceptance remain open.
- Codex Curie readonly delta review completed with no concrete bugs; no GPU
  claims. App-angle roundtrip and comprehensive malformed-frame cases are not
  executable test coverage; URL gating test checks source wiring only.
