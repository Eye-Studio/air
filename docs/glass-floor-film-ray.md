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

## Scope (First Reliable)

**Completed:** bounded **top-face** water-air queries.

- Same floor coordinate contract: local metres, cell pitch `cellSizeM`,
  `floorY`, floor-division cell indices, domain ±4096 m.
- Finite **positive** thickness required per occupied cell.
- True hit parameter `t` (caller direction units) and outward water→air
  geometry normal on the top face (`±Y`).
- Traversal: XZ floor-grid DDA + O(log N) lexicographic `(iz,ix)` lookup.
  No all-cells scan per ray. Ordering is authenticated before lookup.
- Neighboring wet cells do **not** invent a water-air interface on a shared
  filled face; shared top edges reject as `ambiguous_boundary`.
- Opaque floor `y = floorY` is **not** a dielectric interface.
- Invalid packet, ambiguous boundary, budget exhaustion and unsupported
  side/inside reject with `valid=0` — never as transparent air.

**Not completed / unsupported:** side-face dielectric queries, film-interior
launches, unequal-thickness vertical ledges above a shorter wet neighbor,
production transport wiring, GPU image/FPS, native/browser activation.

## Hit Contract

`FloorFilmRayHit`: `valid`, `hit`, `reason`, `cellIndex`, `t`, `thicknessM`,
`normal`.

| reason | Meaning |
| --- | --- |
| 0 | ok (certified hit or miss) |
| 1 | invalid_packet |
| 2 | ambiguous_boundary |
| 3 | budget_exhausted |
| 4 | unsupported_side_or_inside |

## Checks And Open Gates

Focused Node source + CPU geometric/reference cases (wet adjacency, invalid
packet, ambiguous edge, budget exhaustion, interior unsupported, floor
non-dielectric, top-face hit distance/normal). Optional Naga only when an
existing `AIR_WGSL_VALIDATOR` / local D validator is already present — no
install. No GPU, browser, deploy or production admission was run.

### Gaps for integration

1. Side/inside optical geometry and unequal-thickness ledge interfaces.
2. Shared renderer binding / bounce consumer (still unwired).
3. Actual GPU probe execution and visual puddle/dielectric acceptance.
4. Native parity and ordinary FPS.
