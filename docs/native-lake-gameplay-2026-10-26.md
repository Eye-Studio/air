# Native Lake: Shared Authoring And Bottom Contacts

## Implementation

`native/tools/export-lake-scene.mjs` evaluates the actual game Lake factory in
a DOM-free VM. Geometry uses the same serializer as Planet, excluding the player;
the exact relocated dry-shore player position remains f64. Terrain and water are
the actual shared GPU packer views, not padded capacities or another basin model.
Cargo watches the factory, basin, terrain runtime, packers and wave model.

`native/src/scene/lake.rs` admits the typed versioned packet, reuses geometry
validation, and requires enabled matching terrain/water frames. The pure packet
admission module moved from gfx to `scene/surface_packets.rs`; SceneBuffers
reexports it for existing probes/tests. No scene-to-RHI dependency was added.

The ordinary native menu now exposes Lake. `PlanetScene::lake_spawn` owns its
surface data and authored props. Renderer chooses WorldWater from actual Lake
data, uploads the height payload on scene load, and encodes only view-local
origin copies before trace. Leaving Lake clears surface headers. Failed scene
admission returns to the menu rather than silently rendering a partial scene.

Jolt consumes the packed height lattice: same east/up/south axes, f32 heights,
triangle diagonal and upward winding. Local vertices are transformed/rebased
in f64 before f32 conversion. ROLE_GROUND mesh is not a water collider. Tangent
planet ground is suppressed within horizontal terrain coverage regardless of
altitude, and restored outside coverage without rebuilding dynamic bodies or
recooking the terrain. Full origin rebasing preserves live bodies.

Packed f32 axes require a 1e-6 physics admission tolerance, not 1e-10. The actual
Lake integration test reproduced rejection before this correction. Do not
renormalize collision axes independently from rendered geometry to hide it.

Player spawn is exactly the authored player center, never sphere-radius snapped.
Terrain support only classifies grounding; Jolt owns position/velocity. Free and
follow cameras use triangle-ground clearance inside the patch, allowing views
below the analytic planet surface. Water never blocks the camera.

Lake weather is game/world data, not a global video setting. Tab exposes a
separate Lake weather panel. Storm0..1 and wind0..50m/s modify only the shared
water header; no shader recompilation, terrain upload or physics reset. Per-eye
origin rebase still runs after header changes, and temporal history is reset.

## Reproducible Checks

- `node --test tests/native-planet-authoring.test.mjs tests/native-lake-authoring.test.mjs`:
  13 PASS. Independently evaluated factory/packer property equality, actual dry
  spawn, deterministic/different seeds, exact used height payload and CLI/import.
- `node --test tests/native-medium-bindings.test.mjs`: 4 PASS.
- `npm test`: 1480 total, 1465 PASS, 15 skipped, no failures (18.95s).
- Native TestOnly with native-jolt: 87 PASS, 17 ignored (5.62s). Includes actual
  Jolt flat/rotated/1e12 terrain rest/rebase/edge contacts; authored Lake player
  rests, walks from shore and descends below planet radius to the basin bottom.
  Also checks below-radius free/follow camera and bounded weather updates.
- Final all-target CheckOnly PASS (1.36s), BuildOnly PASS.

Logs: `.air-agents/native-lake-{integration-tests,final-tests,final-check,
final-build,node-suite}.log`. The first integration run failed on strict-axis
admission; final tests contain its successful regression.

Actual ordinary DX12 RTX3060Ti window,1280x800: Lake menu entry, island, house,
props, astronaut, water and complete reflection readiness inspected. No ERROR
or validation failure in the window log. The first run's HUD showed77..91FPS,
which is not an isolated rolling GPU benchmark or a cross-platform FPS promise.
Cold stages remained slow: directPrepare16.50s, glassSolarLighting11.64s,
specularSolarLighting11.12s. No fast-compilation acceptance is claimed.

## Limits And Follow-Up

This connects the common Lake to native; it does not fix every pre-existing
water optical defect. Surface looks overly bright from the initial low-angle
view. Underwater object transmission, caustics, realistic breaking/foam/spray,
wetness/drying, complete browser/native optical equivalence and isolated
performance remain acceptance gates. Final rebuilt live weather UI changed
storm0.15->0.96 with immediate water image change, unchanged ready stages and
no ERROR/Validation/Lake-weather failures. Final PID26568 returned to MENU
to release scene GPU work. Existing native menu is still not the requested Figma
design. Authored prop physics materials still use the existing native defaults.
No native Rocket/staging/XR completion or full-goal completion is implied.

Cursor6724fb3a completed exporter/tests in197.083s, exit0, three allowed paths,
no violations/no retry. Coordinator reviewed and integrated. Codex Beauvoir
implemented Jolt descriptor/mesh/tests in one allowed path, focused5PASS;
coordinator reviewed, corrected packed-axis admission and ran integration.
Both workers finished; no recursive workers or duplicate GUIs were launched.
This native milestone does not update public web runtime or imply a web deploy.
