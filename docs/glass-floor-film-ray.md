# Glass Floor Film Optical Geometry Reader (QA)

Shared WGSL optical geometry reader for the **accepted** floor-film thickness
packet layout (`packFloorFilmThicknessPacket` /
`publishFloorFilmVolume` cells sorted by `(iz, ix)`). No production default,
no screen decal, no production host flag.

## Entry Points

| Path | Role |
| --- | --- |
| `shaders/compute/liquid-floor-film-ray.wgsl` | Reader (`floorFilmRayIntersect`) + optional QA probe |
| `shaders/webgpu/glass-liquid-view.js` | Opt-in `floorFilmOptics` embed (reader only; no probe bindings) |
| `rhi/glass-liquid-view.mjs` | Binds privately branded owner-issued still-leased accepted snapshot (`field`/`caps`/`film` + same-revision joint `renderStatus`) at binding 4 |
| `tests/water-floor-film-ray.test.mjs` | Source/geometric/reference/failure cases |
| `tests/glass-sparse-view.test.mjs` | Default ABI + branded optic binder pins |
| Packet / optic lease ABI | `rhi/liquid-floor-film-publication-gpu.mjs` |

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

### Glass dielectric embed (QA opt-in)

Disabled by default: binder ABI and generated WGSL stay byte-identical unless
`floorFilmOptics:true` (source) and a privately branded owner-issued
still-leased `qaFloorFilmSnapshot` (RHI) are provided together. Duck-typed /
copied / foreign / revoked handles and unrelated status buffers are rejected.
No production host flag. CPU must never synthesize a fake valid joint status.

- Reuses reader functions without compute probe bindings (`binding(4)` packet).
- RHI bind requires authentic same-revision **32B joint** `renderStatus`
  matching `sparsePublicationAdmitted` + `glvCapsAdmitted` (GPU-copied lease;
  `status[0]==0`, `status[5]==revision`, `status[7]==1`). Film-only publish
  without that joint certificate keeps optic bind disabled.
- Compares true nearest film interface against glass / opaque floor / wall /
  analytic caps / sparse field water. Ties/races → explicit diagnostic
  (`GLV_DIAG_FILM_RACE`), never a silent miss.
- Film hits carry water↔air medium state into the existing dielectric path
  (`waterBefore`/`waterAfter` + path `medium`), not a reflection tint.
- Opaque floor still terminates transport.
- Exact on-film relaunches nudge by hit bias; certified mass-cap-style
  origin-side intervals are **not** claimed.
- Separate `floorFilmPhysicalFirstHit` diagnostic mode shades physical
  first-hit only and is **not refractive proof**.

**Not completed / unsupported:** production transport wiring, GPU image/FPS,
native/browser activation, ordinary scene admission. Sparse film staging still
omits `joint.encode`, so the default sparse handoff path does not supply the
32B joint render-status lease required for optic bind.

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
Glass sparse-view tests pin default ABI identity and branded optic binder
accept/reject (fabricated, foreign/copied, stale/revoked, mismatched status).
Publication tests cover branded lease + optional joint render-status proof.
Optional Naga only when an existing `AIR_WGSL_VALIDATOR` / local D validator is
already present — no install. No GPU, browser, deploy or production admission
was run. Assembly/Naga success is not GPU or visual validation.

### Gaps for integration

1. Sparse floor-film staging omits joint publication, so authentic 32B joint
   render status is not leased on the default handoff path; optic RHI bind
   stays disabled unless a GPU-copied joint status producer is supplied to
   `prepare({ renderStatus })`.
2. Actual GPU probe/view execution and visual puddle/dielectric acceptance.
3. Certified origin-side film continuation (mass-cap-equivalent), not only
   nudged relaunch / physical first-hit diagnostic.
4. Native parity and ordinary FPS.
