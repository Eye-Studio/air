# Jolt browser physics integration

Pinned package: `jolt-physics@1.1.0` (official
[JoltPhysics.js](https://github.com/jrouwe/JoltPhysics.js) npm publish).

## Loader contract

- Browser loads `/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js`
  (dev: `tools/static-server.mjs` maps that path to `node_modules/jolt-physics`;
  prod: `tools/build.mjs` copies the file into `dist/vendor/...`).
- `loadJolt()` **awaits the module default factory** (`await factory()`), then
  builds `EngineJoltBody.createJoltBodyAdapter(Jolt)`.
- Facade `preferredBackend` defaults to `jolt`. Active backend is `jolt` only when
  `body.ready && stepBody && !stub`. Old stub (`ready:false` / `stepBody:null`)
  never reports ready.
- UI/scene selection is honored in **all** scenes (lab included); there is no
  lab-only force to the JS backend.

## Simulation

- Owns one `JoltInterface` + `BodyInterface` world in a **local float frame**.
- World positions stay JS `f64`; convert with `world - anchor` / `local + anchor`.
- **Anchor is always near the player** (including orbit ~200 km and high-altitude
  flat teleports). Do **not** project the anchor onto the planet surface.
- Rebase when the player drifts beyond ~180 m from the anchor.
- Distant planetary ground is **omitted** when altitude ≥ ~40 m (orbit has no
  planet-tangent body). Near-surface Earth uses a tangent box whose max true-sphere
  error at the rebase limit is `R - sqrt(R² - d²)` (tested).
- After each step, an exact local sphere query only pushes the player *out* of the
  true planet surface (no flat Y snap).
- Gravity: `g` preserves `0` (`Number.isFinite`); optional `gravityScale` multiplies.
- Dynamic `SphereShape` bodies for the player and decorative spheres.
- Static oriented `BoxShape` bodies; convex radius is clamped below the smallest
  half-extent so thin authored boxes stay valid.
- Sphere positions are **not** `SetPosition+Activate` every frame. Sync only on
  external mutations / teleports / analytic ring corrections; velocity sync covers
  jump/locomotion and wakes sleeping bodies when changed. Sleeping support contacts
  are cached so `grounded` stays correct.

## Scene / collider revision

- Prefer explicit `sceneRevision` / `colliderRevision` args (no per-frame dump of
  huge dynamic positions).
- Fallback fingerprint covers box center/axes/half and sphere radius/mass only.

## Shared collider description

`EngineJoltBody.describeColliders(...)` returns `{ version: 2, colliders[], limitations }`
for reuse by a future native Jolt path. Do not treat JS readiness as native parity.

## Honest gaps

| Topic | Status |
| --- | --- |
| Orbital ring / tube walls | **Not** in Jolt. Post-step `EngineRing.collideSphereWithRing` only. |
| Planet curvature | Bounded tangent plane near surface; omitted in orbit; exact out-push guard. |
| Native Jolt | Separate goal gate; this document covers browser only. |
| Decorative sphere push / flat snap | Disabled on the Jolt facade path (solver owns contacts). |

## Checks

```text
node --test tests/jolt-runtime.test.mjs tests/player-locomotion.test.mjs
```

Tests drive real WASM through the adapter and the production facade.
Coordinator also verified actual Earth-scale solver settling, millimetre movement
and loss of grounded support after a jump. The existing production browser tab
loaded the local runtime and displayed active `Jolt body`, with no console errors.
These checks do not prove native Jolt parity or interactive scene performance.
