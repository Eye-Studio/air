# Curved Sector Source Enclosures

## Implementation

Research-only, no ordinary renderer or native selection. The rejected flat
triangle cover is NOT re-enabled. Canonical terrain sampling stays unchanged.

- `engine/geometry/cube-sphere-geographic.mjs` computes conservative CPU-f64
  geographic bounds for all six cube faces through level30, including interior
  latitude extrema, pole-containing cells and unwrapped date-line arcs.
- `engine/terrain/blocked-height-ranges.mjs` indexes every source node in4x4
  blocks and a min/max hierarchy. Query rectangles are half-open NODE ranges;
  complete intersecting blocks may over-enclose, never corner-only extrema.
 4320x2160 inputs need less than7MiB of index, not a full node-level pyramid.
- `engine/terrain/planet-sector-height-bounds.mjs` snapshots and validates an
  immutable logical packet, queries global ERP and optional fine602 support,
  includes pole averages and all active actor/camera point nodes, then adds an
  explicit arithmetic reserve. v1/v3/v4 parent1 only; v2/parent2 reject, requiring
  canonical fallback. No point-support culling is claimed: CPU geographic and
  GPU local point projections have not been certified equivalent.
- `engine/terrain/planet-sector-cover.mjs` cooks the existing complete balanced
  globe plan into curved source-height sectors and a stackless cube-quadtree
  AABB hierarchy. CPU traversal returns ALL candidate shell intervals, not
  nearest terrain hits or replacement normals. No per-frame source scan.

Generation/radius, owned packet copies, bounded allocation and complete globe
coverage are required. Shared/malformed data reject before publication. Every
new owner/result explicitly has `gpuAdmitted:false`; none is installed in RHI.

## Checks

21 focused tests pass. Full3436tests:3403PASS33skip0fail,92.100431s, concurrency4;
raw output in the evidence directory. No Cargo/build/GPU ran concurrently.
Independent Codex reviewer McClintock found that existing
point-schema validators allowed non-2:1 ERP extents. The NEW source boundary
now explicitly rejects those; authentic v3/v4 mutation regressions pass. Existing
samplers and unrelated capability-selection policies were not changed.

`tools/planet-sector-source-probe.mjs` reads the bounded historical fixture in
`ROOT/.air-agents/single-point-relief-v1`, verifies logical byte count plus64zero
binding padding bytes, saved shader-code hash, completion markers and report
shape. It records independent hashes of all four actual inputs. Important:
the historical receipt's `packetSHA256` identifies the upstream recording,
NOT `relief.bin`, and the probe does not mislabel it.

Saved result: `docs/evidence/planet-sector-source-2026-11-01/actual-source.json`.
Actual v3 logical2958429floats,2160x1080 overview, fine602 and513x513 point:
3523 historical GPU height/lat/lon rows,17615 cell checks at levels0/4/12/20/30,
all pass. Complete refined264leaf/351node CPU traversal retains every historical
surface witness. Mean67.965visited nodes, maximum71. Index1800504bytes.
Observed one-shot source preparation50.6714ms and independent full cover
preparation72.8948ms. The tool deliberately prepares separate owners: do not
add these as a production-frame cost or call them an FPS improvement.

Reproduce from this research worktree:

```text
node --test --test-concurrency=4 tests/blocked-height-ranges.test.mjs tests/cube-sphere-geographic.test.mjs tests/planet-sector-height-bounds.test.mjs tests/planet-sector-cover.test.mjs tests/planet-sector-source-probe.test.mjs
node tools/planet-sector-source-probe.mjs <ROOT>/.air-agents/single-point-relief-v1 <output.json>
```

## Open Acceptance

Clarification from actual field successor: historical values.x in that3523row
probe is `globalReliefSampleHeight`, i.e. parent/fine sampling, NOT the complete
locally blended point field. Do not cite it as full point-surface validation.
`docs/planet-sector-field-gpu-2026-11-01.md` executes complete CURRENT field
roots: containment passes but the overall canonical residual gate FAILS.

Historical saved report/source consistency is useful but NOT a fresh dispatch
or cryptographic proof of source/report linkage. No whole-field GPU numerical
correspondence, source-certified portable f32 enclosure, RHI buffer/cohort
publication, original root/mask/normal range consumption, final image, full
shader compilation, native game or production FPS is accepted by this work.
The broadphase's previous separate Vulkan gate remains separate evidence.

Next: pack the whole hierarchy and existing192B view-sector descriptors into
one immutable source-owned bank, verify actual GPU candidate traversal (including
omitted-query controls), then consume candidates with the ORIGINAL field/root/
masks/normals. Unknown/unsupported must retain canonical search. No retry of
the rejected per-step mixed min/max search or planar chord surface authority.
