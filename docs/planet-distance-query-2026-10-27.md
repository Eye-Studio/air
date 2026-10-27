# Planet Distance Queries

## Implementation

`shaders/webgpu/global-relief.js` separates the certified root solver into
`intersectGlobalReliefDistance`. The normal-bearing wrapper calls that same
solver and reconstructs the normal only on a hit. Tolerances, iteration bound,
over-relaxation certificate, inside exits and miss behavior are unchanged.

`shaders/webgpu/ray-intersections.js` assembles the distance-only body helper
from the same body-query source. It retains footprint masking, fallback sphere
roots, explicit terrain priority and near-ray threshold. Only its global-relief
call omits normal reconstruction. Atmosphere and existing visibility callers
already use the scalar `intersectGravityBody` API; shading keeps the full hit.
No new runtime pass, binding, texture or quality toggle is introduced.

This removes four explicit height-field normal samples from each successful
global distance query at source level. A driver may already eliminate some
unused normal work: no measured whole-frame speedup is claimed.

## Verification

- `tests/global-relief-distance.test.mjs`: executes both actual assembled body
  helpers across 48 combinations (96 calls) of global/fallback, masked roots, miss/near/
  positive roots and explicit terrain priority. Same distance and zero extra
  global normal-query calls in the scalar helper; disabled/worldless unchanged.
- Full Node suite: 1695 pass, 15 skip, 1710 total, 35.5 seconds.
- Offline native Cargo/Naga check passes, 9.1 seconds; default pass assembly
  passes. These are not native runtime execution or performance evidence.
- Clean559d1cbb web build passes in130.9s, app.399a9f6f3f.js,
  builtAt02:47:35.775Z. Exact local HTTPS/UI/bundle verification passes using
  `node --use-system-ca tools/verify-web-release.mjs https://localhost:4173/ 559d1cbb3bf25ccc5d29f199fa6bfc0cc4b7e586`.
  Default Node trust failed; system-CA verification succeeds without disabling
  certificate checks. Clean build removes the temporary source QA overlay.
- Ordinary clean build at `?scene=earth&geoLat=23&geoLon=0&geoHeight=200000&geoSun=1`
  renders NASA Sahara surface, ETOPO35/12, Jolt resident/zero waits and4of4photos.
  Atmosphere ready, reflections still compiling at capture; current-build errors
  empty. `distance-ordinary.{png,txt}` and `distance-ordinary-errors.json` in the
  same evidence folder. View is visibly soft, NOT accepted final image quality.
  These options move/light the diagnostic camera, not enable terrain or move
  the actor. Automated1FPS remains unsuitable for foreground performance.
- Existing Chrome/RTX3060Ti local HTTPS GPU fixture:
  `tests/global-relief-oblique-gpu.html?wide=1&frame=1`, 4225 production-projection
  rays, no misses, max f64-oracle ray delta 1.775338486m. Every scalar root is
  bit-identical to the normal-bearing GPU root. Raw report:
  `docs/evidence/planet-surface-2026-10-27/distance-gpu.txt`.
  WGSL SHA f14f7c0844eef3595ce375aa88576637db382888eb1d9204a68a2f8895996fe7.

## Ordinary Scene Diagnosis And Limits

The unflagged Earth scene reached atmosphere/reflection readiness, Jolt resident
with zero waits, ETOPO 35/12 and NASA 4/4. Its initial dark interior is NOT a new
proof of displaced terrain: `engine/scene.js` deliberately starts the actor at
the house center (east5.5/north-6), and browser initial yaw180 faces its windows.
Source review found no double elevation addition. The character's independent
ambient floor (`env/browser/app.js`) versus Ray/AmbientOff world surfaces can
explain a bright actor in a dark house. Correct interior/sky transport, semantic
camera blockers and slope-safe authored house placement remain open. Do not
hide them by moving the spawn or brightening geographic albedo.

Codex validator Confucius completed a bounded read-only placement review and
was closed; no files changed by it. No new Cursor retry was started for the
earlier terminal timeout. Browser reused, native window and HTTPS server kept.

Normal scene image quality, foreground FPS, startup compilation latency,
native fine-surface integration, poles, finer imagery and the entire original
goal remain open. This is a checked query refactor, not whole-planet completion.
