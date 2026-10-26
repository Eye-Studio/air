# Shared Planet Authoring In Native

## Data Path

The former native Planet scene independently authored five spheres and a solid
house-sized box. `native/tools/export-planet-scene.mjs` now evaluates the actual
`engine/world.js` + `engine/scene.js` factory at build time in a DOM-free VM.
The ordinary native Planet consumes the resulting planet-scene.json from Cargo
OUT_DIR through `native/src/scene/authoring.rs`; `native/build.rs` tracks source
changes and fails when export fails. No tracked hand-maintained geometry copy.

Schema1 contains body radius, latitude/longitude, eye height, all nonplayer spheres
and boxes with actual materials/axes/dimensions. Current output31spheres/13house
parts, including door and window openings. The source player sphere is excluded
because the existing native player owns its own rendered/physical character.
The native snapshot uses seed0x414952 for reproducibility; ordinary browser
randomness is unchanged. Bodies with another radius require explicit schema/
world-contract work rather than silently placing this Earth snapshot elsewhere.

Exporter computes world - surfaceAnchor - up*eyeHeight as JavaScript f64 before
native narrows local values to f32. Body translation is supplied by native;
absolute Earth-sized coordinates never enter the per-object f32 packet.
Signed zero is normalized for stable JSON. No handedness mirroring: actual source
box axes are used (right-handed east/up/south for physics).

Native rejects unknown/schema/body mismatch, overflow/nonfinite values, excessive
counts, nonpositive/underflowing dimensions, invalid roughness/reflectivity and
nonorthonormal/left-handed axes. Capacity failures are errors, not truncation.
All13boxes get the existing static-wall collider role; rendering and Jolt consume
the same imported geometry. Camera/spawn/control behavior is not reauthored.

## Executed Evidence

- Focused Node6PASS: every property matches a separately evaluated source
  factory; exact player exclusion; seeds; local offsets; real house/door clearance
  for.36m radius; actual CLI output/import-safe behavior; invalid seeds rejected.
  native-planet-authoring-node.log. Initial draft tests had VM array-prototype
  and signed-zero comparison failures; repaired with plain JSON contract and
  canonical signed zero, not looser numeric tolerances.
- Full npm test1469total/1454PASS/15skip/0fail16.90s:
  native-authored-planet-node-suite.log.
- Native regular tests73PASS16ignored4.97s before final CLI-only canonicalization;
  native-planet-authoring-tests.log. Actual Jolt lab/planet/orbit tests pass with
  the changed prop/box counts. Final source test log is
  native-authored-planet-final-tests.log:73PASS16ignored/0fail5.61s.
- BuildOnlyPASS16.66s; CheckOnly all native targetsPASS11.72s:
  native-authored-planet-build.log/native-authored-planet-all-targets.log.
- Real windowed1280x800 DX12 RTX3060Ti Planet started; optional reflections
  fully ready, no ERROR/Validation lines. Inspected actual multi-part house,
  many colored reflecting spheres, actor and sky/ground; Jolt step counter
  advances. Log native-authored-planet-stderr.log. No measured FPS claim.
  Passage through the doorway was tested geometrically, not a manual walking
  sequence in the actual application.

Logs are local `.air-agents/` evidence. Native6348 intentionally closed from MENU
for relink; final3164 remains the only native game process, returned to MENU by
Computer Use and confirmed by image. Existing browser flight/server untouched.
No browser build/deploy, new browser tabs or visible terminal windows.

Cursor9252e0f9 timed out240.978s/exit1 with two-file draft and no report/violations;
coordinator reviewed/integrated/fixed tests, rejected silent unsupported-object
omission, corrected materialType mapping and executed all acceptance checks.
No paid retry; draft is not a completed worker implementation/review.

## Open Scope

This is Planet geometry/material authoring parity, not Lake delivery. Lab still
has independent native authoring. Native terrain/water buffers are disabled
headers only; Lake needs shared basin/terrain/wave data plus rendering/physics
integration, not an unrelated native visual approximation. Native prop mass,
friction/restitution still use existing gameplay defaults instead of all authored
browser values. DEM/imagery, player spawn parity, water optics/storms, rocket,
XR, native menu design and cold compile/FPS remain original open requirements.
