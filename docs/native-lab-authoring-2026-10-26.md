# Shared Native Lab Authoring

## Implementation

`engine/scene-lab-room.js` is now the Lab geometry, prop material/contact,
emitter and spawn source for both hosts. `native/tools/export-lab-scene.mjs`
evaluates that actual factory with `world.js` and `player.js` in a DOM-free VM.
It uses the existing deterministic native scene seed, exports Lab wrapper v1
with nested common geometry v2, and runs from `native/build.rs`.

The wrapper carries player center/radius, explicit ground/static-wall box roles,
and line-light endpoints, radius, color and emitted radiance. The common
`native/tools/export-planet-scene.mjs` serializer now packs emissive boxes using
the browser's existing negative-reflectivity lane. This is the shared primitive
ABI, not negative physical reflectance or a new shader layout. Nonemissive
Planet/Lake packets retain their previous representation.

`native/src/scene/authoring.rs` admits common geometry against the expected body
radius (zero for local Lab). `native/src/scene/lab_room.rs` strictly imports the
wrapper, rejects invalid roles/counts/capacities and f32-collapsed light segments,
and removes the independent room, fixture and six-sphere construction.
`native/src/scene/mod.rs` anchors the default camera at the authored actor spawn.

`native/src/player/gameplay.rs` now maps Lab and Planet/Lake parallel physics
metadata through one descriptor path. Count/role mismatches fail before zipping
or creating Jolt. Lab actor spawn is the authored center, not camera-forward4m.
The player80kg/no-bounce policy is unchanged. Prop mass/friction/restitution come
from the factory; friction is nonnegative and is not capped at1.

## Invariants And Evidence

- Actual factory exports8boxes,2line lights and31nonplayer sphere slots:14visible
  decorative props and17dormant authored slots. Preserve stable slot order and
  player exclusion; do not invent a visibility/activation heuristic here.
- Node property tests compare the actual independent factory's positions,
  materials, contact values, roles, emitters and seed behavior. Malformed packet
  tests exercise capacity/count/range and f32 narrowing rejection. Existing
  radiometry tests now consume exported authoring instead of matching a deleted
  hardcoded Rust lamp constant.
- `node --test tests/rocket-follow-camera.test.mjs tests/rocket-follow-host.test.mjs`:
  9PASS (separate confirmation of the existing browser Rocket view; no new port).
- Focused Lab/radiometry13PASS. Full `npm test`:1490total,1475PASS,15skip,0fail.
- `native/tools/run-native.ps1 -TestOnly` with native Jolt and the existing
  configured libclang:93PASS,19ignored,0fail in10.01s. Includes actual authored
  physics mapping and existing Lab rest/walk/wall/jump/free-camera tests.
- `-CheckOnly` (all targets) PASS12.04s; `-BuildOnly` PASS8.76s. These are not GPU
  runtime or performance evidence. Existing compiler warnings remain.
- Actual windowed1280x800 DX12 RTX3060Ti process22388: Lab entered, all listed
  base/specular stages ready, image inspected, Jolt step count advancing,
  C switched to free camera, M returned to menu. Log contains the Lab optional
  reflection-ready marker and no error/validation failure. No native restart
  needed for this final observation; the previous coordinated rebuild was used.

Local test logs are in `.air-agents/native-lab-authoring-{node-suite,final-tests,
check,build}.log`; actual window logs use `native-lab-shared-window-*`. These
ignored local logs are not portable repository assets; rerun the named checks.

Cursor job `native-lab-authoring-20261026-v1-b08bdcf2` completed151.415s, exit0,
two allowed files, no scope violation or paid retry. Coordinator reviewed and
strengthened admission, centralized emissive packing, integrated the native
consumer/physics path, and performed final tests and window acceptance.

## Open Limits

The image still shows multiple distinct projected actor silhouettes under the
linear lamps. This is NOT accepted continuous area-light visibility and was not
fixed by authoring parity. No shadow shader was changed in this milestone.
The screenshot's instantaneous FPS is not a controlled before/after measurement.

Native actor height, contact mixing/policy parity, dormant-slot activation, full
camera/optics/settings/menu parity, native Rocket/staging and live XR acceptance
remain open. The complete original platform/world/water/performance goal remains
active. Browser tabs and LAN HTTPS server15260 were not reloaded or replaced.
This is a native source milestone, not an airengine.tech deployment.
