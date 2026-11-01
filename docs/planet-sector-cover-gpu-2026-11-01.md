# Whole Curved Cover GPU Candidate Traversal

## Contract

Research continuation of e51a50dd CPU source/cover and49f2cb35 single-sector
broadphase. No ordinary RHI/game/default/native selection is changed here.

`packPlanetSectorCoverView` in `engine/terrain/planet-sector-cover.mjs` emits
one owned explicit little-endian camera-relative bank. It requires a privately
owned cover, performs f64 camera/body subtraction through the existing sector
packer and unions OUTWARD-rounded child bounds for all interior nodes.
Maximum512sectors/2048nodes. No extra storage binding is required by the format.

Wire address unit is16bytes:

- Header0: magic0x43534331/version1/nodeCount/sectorCount.
- Header1: nodeOffset2/sectorOffset(2+3*nodes)/totalVec4Count/reserved0.
- Node3vec4: tagged boundsMin, tagged boundsMax, u32sectorIndex/escape/tag1/0.
  Interior sectorIndex is0xffffffff. Leaf escape must be node+1.
- Sector12vec4: existing192B bounds/planes/coefficient-error descriptor.

`shaders/webgpu/planet-sector-cover.mjs` exports shared pure WGSL generation,
building on `createCubeSphereSectorWGSL`. Caller declares `cubeCoverData` in an
owned existing storage bank. `cubeCoverNextCandidate(base,startNode,ro,rd,minT,
maxT)` stacklessly skips disjoint interior bounds and returns ONE leaf candidate
with continuation cursor. Tree order is NOT hit-distance order. Repeated calls
retain all surviving leaves, including later shell sides. Candidates are not
terrain hits and cannot replace root finding, masks, materials or normals.

Invalid header/ray or encountered invalid node/sector returns UNKNOWN with the
entire original valid ray range and terminal cursor. Valid traversal is bounded
by strictly increasing cursor/escape. This is not authentication of arbitrary
buffer corruption: host must own/validate the whole bank and source generation.
Unvisited malformed descendants are NOT exhaustively scanned by each ray.

## Executed GPU Gate

`tools/planet-sector-cover-gpu-fixture.mjs` generates deterministic bank/rays/
complete WGSL fixture and f64 canonical per-sector intervals. Verification
regenerates and compares every fixture byte/reference before reading a report.
u32 report words, completion, finite ordered ranges, unique valid sector ids,
bounded traversal and complete CPU interval containment are required. Frozen
CPU slack: min(1e-5,64*EPS*max(1,abs(endpoint))) parameter units. UNKNOWN cannot
pass valid geometry cases. Malformed cases require FULL original UNKNOWN range.

Actual finalv2 buffer-only Vulkan executor on RTX3060Ti/driver617.42:
18rows,36CPU intervals contained in36leaf candidates,1outward miss,3malformed
UNKNOWN cases, no GPU errors. Corpus includes all6faces, non-unit rays, refined
level16 neighbourhood, both shell sides and1e12 body/camera translation.
Pure test source uses a nonconstant64x32 overview; it is NOT a fine/point source
GPU enclosure certificate or production world-source transition test.

Pipeline creation observed69.8084ms. This is a tiny traversal module, NOT a
full Solar pipeline, controlled cold compilation improvement, dispatch timing,
native game or FPS measurement. No browser/tab/server/native window opened.

Actual omitted-query control also completed all18GPU rows without errors but
numeric verifier REJECTED `GPU lost canonical interval px-0-0/0` as intended.
Source/rays/bank are independently hashed; report and raw inputs are retained
in `docs/evidence/planet-sector-cover-gpu-2026-11-01/{v2-positive,v2-omitted}`.
Earlier17row reports in positive/omitted are historical pre-review evidence, not
the final shader gate. Independent Jason review found an empty internal subtree
escape admission gap; repaired minimum subtree sizes and added the18th actual
malformed GPU control. The actual v2 source was then dispatched once per arm.

Review also found that raw numerical report validation alone does not bind an
execution to a shader. CLI `run` now preflights regenerated current inputs,
hashes the absolute executor, invokes it ONCE with a UUID-fresh report filename,
rechecks all inputs/executor after completion and writes a report-hash sidecar.
CLI `verify` requires that sidecar, current exact regenerated arm/bytes and input/
report/executor hashes BEFORE numerical checks. Missing/stale sidecar, changed
reports and opposite shader arms reject. The standalone numeric function is
explicitly just numerical validation. These local integrity records are not
cryptographic attestation against someone deliberately forging all local files.
After actual v2 execution only the verifier's regenerated-data checks/test were
hardened; unchanged actual v2 bytes/reports were reverified, not re-dispatched.
Jason's follow-up source review confirmed both concrete findings addressed;
reviewer did not independently rerun GPU evidence. Worker is closed.

Executor SHA256:
4944ce59dc24777524b02197dab56d5d006c02df24571e562095b0770cba0e83.

```text
node --test tests/planet-sector-cover-gpu.test.mjs tests/planet-sector-cover.test.mjs
node tools/planet-sector-cover-gpu-fixture.mjs generate <directory>
node tools/planet-sector-cover-gpu-fixture.mjs run <directory> <absolute-executor>
node tools/planet-sector-cover-gpu-fixture.mjs verify <directory> <UUID-report-returned-by-run>
```

Use generate-omitted/run-omitted/verify-omitted for the control; verifier exit1 is expected,
executor completion alone is not acceptance. No paid Cursor retry was made.

## Open Gates

Final targeted3PASS; full3439tests3406PASS33skip0fail92.1457691s, concurrency4,
raw `full-final-tests.log`. Earlier `full-tests.log` predates review fixes and
is retained as historical only. No Cargo generation/build/GPU process ran during
the final full suite. Review and all native fixture processes are bounded.

Actual canonical source-field GPU correspondence (including fine/point blend
boundaries and projection errors); immutable generation/source bank lifetime;
binding16 suffix/RHI atomic publication; ordered ranges consumed by original
root/mask/normal functions; all-ray/frame HDR equality and moving character,
full shaders/startup/performance; ordinary native/browser and public delivery.
`gpuAdmitted:false` remains explicit. Do not deploy this as an FPS fix yet.
