# OFF parent-local grid precomputation

The previous full-RHI candidate is cost-rejected. This prototype moves ONLY the
repeated parentLocalGrid4x4 node scan into immutable world-data preparation; it
does not introduce another derivative formula, threshold or quality reduction.
Implementation engine/world/parent-local-grid-cache.mjs. Planner admits sizes
before allocation/scanning; explicit maxBytes, no shared mutable input buffers.
Private source snapshot during build and private atlas, frozen metadata/read
records; copyAtlas returns a fresh caller-owned mutable copy. Copy allocations
are explicitly outside planner maxBytes and must receive a separate host budget.

Each valid nonwrapping4x4 first coordinate retains8F32 values: dx min/max, dy
min/max, height min/max, validity and spare. Subtraction uses Math.fround, no
quantization, FTZ widening or replacement of subnormals. Signed-zero/FTZ/backend
WGSL agreement is NOT yet qualified. No GPU resources, shader or runtime path
uses this cache. Device limits, residency, stale-data rejection and submission
lifetime remain OPEN before any integration; CPU atlas dimensions alone do not
establish legal GPU texture dimensions or buffer binding capacity.

## Actual pinned packet CPU check

Five unit tests pass (direct-scan parity, F32 rounding, edge/negative/constant
grids, budget failure before scanning, immutable ownership and size planner).
Coordinator built real coarse2160x1080 and fine602x602 caches from pinned field
SHA77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945.
64deterministic rectangles per grid match an independent direct scan bitwise.
Observed build+checks: coarse503.10ms, fine85.58ms. CPU process timings, not GPU
or frame times; preparation must never run in every render frame.

| Grid | Atlas Bytes | Planned Build Peak Bytes |
| --- | ---: | ---: |
| coarse | 74338848 | 83670048 |
| fine | 11481632 | 12931248 |

Combined retained atlas85820480B (~81.84MiB), planned build peaks96601296B.
Peaks exclude original caller packet, consumer copies and GPU allocations. This
memory cost is significant for mobile; do not enable by default or describe it
as a lightweight universal solution without actual backend/cost qualification.

Reproduce: node --test tests/parent-local-grid-cache.test.mjs
Then node tools/parent-local-grid-cache-check.mjs <pinned-global-relief.bin>.
The original complete query capture contains this exact input. No GPU test or
FPS improvement has been established. Next compare actual backend scan/cache
values under an explicit resource budget before another full-RHI cost trial.
