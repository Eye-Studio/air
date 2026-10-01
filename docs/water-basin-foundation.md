# Water basin foundation (2026-10-02)

Bounded CPU lake/island height patch plus a standalone Jolt MeshShape factory.
This is **not** a water renderer, scene integration, or gameplay feature.

## API

| Path | Role |
| --- | --- |
| `engine/water/basin.js` (`window.EngineWaterBasin`) | Deterministic local-meter height grid + triangle-consistent sample/mesh |
| `engine/physics/water-terrain.js` (`window.EngineWaterTerrain`) | Consumes portable mesh + `Jolt` + `BodyInterface` + explicit origin/quat/role |

Defaults: ground `0`, waterLevel `-1` m, lake radius `210` m, maxDepth `12` m below water, island radius `32` m / top `+3` m, halfExtent `256` m, spacing `2` m. Grid is integer (`256` cells, `257²` vertices). No RNG. Mesh positions stay in the local patch (`MAX_LOCAL_METERS=4096`). Frame origin/quaternion on the descriptor are validated only; they are **not** baked into vertices.

`createStaticTerrainBody` builds a static `MeshShapeSettings` body at the supplied **local** origin (already rebased; do not pass planet ECEF). Fill settings-owned `mTriangleVertices` / `mIndexedTriangles`; `Float3` and `IndexedTriangle` are copied on `push_back` and destroyed immediately. After `CreateBody`, destroy `BodyCreationSettings`, `ShapeResult`, and `MeshShapeSettings`. Teardown is `RemoveBody` + `DestroyBody`. Water has **no** collider.

Focused checks: `node --test tests/water-basin.test.mjs tests/jolt-water-terrain.test.mjs` (5/5 on 2026-10-02). Default CPU grid is `257²`. WASM contacts use a 64 m patch (`65²`) so cook stays bounded; rest Y is compared to triangle-sampled mesh height + radius (8 mm). First MeshShape cook grows the Jolt temp allocator (~100 KB observed); later create/destroy cycles do not keep growing. Injected `CreateBody` residual ≤256 B.

## Open integration limits

Do **not** treat this as delivered in lab/orbit/Earth. Main adapter, planet collision, render, and UI were **not** patched.

Unmodified spherical planet geometry still occupies the basin volume. Wiring must mask or replace that sphere **inside the patch** for primary hits, **shadows**, **secondary rays**, and **manual `applyPhysicsProfile` corrections**. Otherwise feet rest on the planet (or a tangent plane) instead of the lake bed, and lighting still sees the globe through the water volume.

No buoyancy, caustics, refraction, flow, or GPU water surface exists here. Native joltc-sys still lacks MeshShape export; this factory is browser WASM only.

Coordinator review rejected grid extrapolation beyond mesh bounds and
unbounded vertical coordinates, fixed nonfinite quaternion norms and made
destroyed body handles return null. Memory evidence is mandatory in tests,
not skipped when instrumentation is absent. These are component checks, not
proof of character walking, production terrain cook cost or shader execution.
