# Glass Floor Film Optical Geometry Reader (QA)

Standalone shared WGSL optical geometry reader for the **accepted** floor-film
thickness packet layout (`packFloorFilmThicknessPacket` /
`publishFloorFilmVolume` cells sorted by `(iz, ix)`). No production default,
no screen decal, no host/pass registration.

## Entry Points

| Path | Role |
| --- | --- |
| `shaders/compute/liquid-floor-film-ray.wgsl` | `floorFilmRayIntersect` + QA probe |
| `tests/water-floor-film-ray.test.mjs` | Source/geometric/reference/failure cases |
| Packet ABI | `rhi/liquid-floor-film-publication-gpu.mjs` |

## Scope (Bounded Reliable)

**Completed:** top-face, side entry/exit, and inside top exit water-air queries.

- Same floor coordinate contract: local metres, cell pitch `cellSizeM`,
  `floorY`, floor-division cell indices, domain ±4096 m.
- Finite **positive** thickness required per occupied cell.
- True hit parameter `t` (caller direction units) and outward water→air
  geometry normal (`±Y` top, `±X`/`±Z` sides).
- Traversal: XZ floor-grid DDA + O(log N) lexicographic `(iz,ix)` lookup.
  No all-cells scan per ray. Ordering is authenticated before lookup.
- Neighboring wet cells do **not** invent a water-air interface on a shared
  filled face (wet-wet interior). Shared top edges reject as
  `ambiguous_boundary`.
- Unequal vertical ledges only where occupancy changes: dry neighbor, or
  above a shorter wet neighbor's top. Exact ledge/top heights are ambiguous.
- Opaque floor `y = floorY` is **not** a dielectric interface (interior
  downward launches miss rather than hit the floor).
- Invalid packet, ambiguous boundary and budget exhaustion reject with
  `valid=0` — never as transparent air.
- Exact simultaneous XZ corner steps reject as `ambiguous_boundary`
  (documented unsupported uniqueness).

**Not completed / unsupported:** production transport wiring, GPU image/FPS,
native/browser activation, shared renderer bounce consumer.

## Hit Contract

`FloorFilmRayHit`: `valid`, `hit`, `reason`, `cellIndex`, `t`, `thicknessM`,
`normal`.

| reason | Meaning |
| --- | --- |
| 0 | ok (certified hit or miss) |
| 1 | invalid_packet |
| 2 | ambiguous_boundary |
| 3 | budget_exhausted |
| 4 | unsupported_geometry (reserved; corner/edge cases use ambiguous) |

## Checks And Open Gates

Focused Node source + CPU geometric/reference cases (top, side entry/exit,
inside top exit, wet-wet / unequal ledge occupancy, neighbor edge ambiguity,
XZ corner ambiguity, invalid packet, budget exhaustion, floor non-dielectric).
Optional Naga only when an existing `AIR_WGSL_VALIDATOR` / local D validator is
already present — no install. No GPU, browser, deploy or production admission
was run. Assembly/Naga success is not GPU or visual validation.

### Gaps for integration

1. Shared renderer binding / bounce consumer (still unwired).
2. Actual GPU probe execution and visual puddle/dielectric acceptance.
3. Native parity and ordinary FPS.
