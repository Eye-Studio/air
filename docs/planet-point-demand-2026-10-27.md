# Planetary point-relief demand

## Implementation

The Earth scene now requests real GLO-30 point DSM by global coordinates,
before authored prop placement and Jolt creation. This is an overlay of the
shared spherical radial height function, not an independent floating plane.
`env/browser/scene-location.js` enables it for Earth; `?pointRelief=0` opts out.
Other scenes retain their existing policy.

- `engine/terrain/point-relief-demand.mjs`: bounded 1/16-degree interests with
  hysteresis, independent of the older 5-degree ETOPO interest.
- `tools/prepare-point-relief-region.mjs`: 513-square, globally phased
  one-arcsecond point lattice, cross-degree/date-line crops, real native
  latitude-dependent longitude postings, immutable provenance and SHA.
- `tools/point-relief-store.mjs`, `tools/point-relief-http.mjs`: verified
  permanent regions; only metadata GET can request preparation. HEAD and
  binary GET are read-only. Failure retains the genuine planetary parent.
- `tools/permanent-data-jobs.mjs`: imagery and terrain share one active worker
  and a bounded total queue. Production also shares disk/rate admission.
- `env/browser/point-relief.mjs`, `global-relief.mjs`: bounded, cancelable
  same-origin acquisition, integrity verification, two-field residency and
  existing atomic CPU/mesh/Jolt/GPU publication. An active point surface is
  never silently downgraded on network failure.
- `engine/terrain/height-grid.js`: async mesh yields use a 4ms CPU budget
  after an initial genuine task yield; arithmetic/sample order is unchanged.

The existing v3 GPU radial field and camera-relative descriptor are documented
in `point-relief-integration-2026-10-27.md`; no shader ABI changed here.
Point-enabled collision meshes use 4m spacing, 512m half extent.

## Assets And Distribution

Permanent source/cooked data remain under
`assets/world/terrain/copernicus-dem-30m/`, not disposable cache. Three actual
regions were prepared, each 1052676 bytes:

| Region | SHA-256 |
| --- | --- |
| 16/3481/548 | 745da8f7fadec017e281f153a0d55f2d69ae9a1310e1a15da5c24de9de986017 |
| 16/3482/548 | e973f484711bc477193a95b2c70cfb91fdea19a48268b935322041d43e23fef3 |
| 16/2880/1072 | c1b04e59d94e415522aac4d77ca150934c57545964c1cb0ffbe1d1d1d8a5c3b1 |

The default23/0 region uses four genuine source degrees, N23W001/N23E000/
N22W001/N22E000. Prepared DSM includes buildings/vegetation, not bare-earth DTM.
Required modified-data attribution, disclaimer, licence URL and nonendorsement
are supplied by HTTP metadata and the active scene notice. Raw source receipts
retain their attribution-review flag; they are not rewritten to fake approval.
Official licence: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf

Docker sidecar and Nginx now route the point endpoint beside imagery, under
the same owned permanent volume. `tools/verify-point-relief-release.mjs`
checks the actual public endpoint, licence metadata, pinned default-region
bytes and geometry before the existing deployment success notification.
These source changes are not evidence that production has already updated.

## Executed Checks

- Final Node suite: 2020 total, 2005 pass, 15 skip, zero failures, 38.265s.
- Actual permanent-data/Jolt integration: three point-region swaps inside the
  same ETOPO parent, 360 contact steps at body translation1e12; max gap
  0.0088352m, render/collider radial difference0.0061615m. GPU transaction in
  this test is a fixture, not new GPU execution.
- Mosaic tests cover both hemispheres, posting transitions and date line;
  shared overlap heights agree below1e-7m. Loader corruption/abort/fallback,
  queue saturation/admission, immutable publication and verifier controls pass.
- Shader assembly passes; it is not pipeline execution or a speed measurement.
- Trusted local HTTPS release probe passes against the actual running server:
  default23/0 receipt, licence, pinned1052676bytes and point geometry verified.
- Clean72804bd5 browser build124.2s, app.0d92785b04.js /
  character.470263a3c6.js, built2026-10-27T10:49:20.060Z. Trusted HTTPS revision,
  HTML references, bundle bytes and declared UI assets PASS.
- Ordinary Earth at spawn55.74/37.62, free camera1500m: actual city/river
  photograph on planetary surface, GLO-30 GPU source, point region16/3481/548,
  EGM2008=129.4m, Jolt geographic collider/waits0, atmosphere ready, errors[].
  Two ESA LOD12 layers acquired. No separate floating terrain quad in checked
  overhead image. Reflections still compiling; automated cadence about1Hz is
  NOT a controlled FPS result. Actor camera132.1m inside authored dark house
  retains the preexisting lighting defect, so image quality is NOT accepted.
  Actor screenshot/DOM: `docs/evidence/planet-point-demand-2026-10-27/`.
- Offline Cargo/generated WGSL/Naga check passes8.00s/52warnings; no native
  GPU execution or native point-source activation is claimed.

## Open Acceptance

Ordinary full-quality image/foreground performance and public activation remain
required. Far free-camera fine30m residency is NOT
implemented: it retains the separate ETOPO camera layer and detailed imagery.
Missing source degrees, oceans and unsupported fine poles use genuine parent
data. Whole-planet fine coverage is on demand, not a downloaded global30m pack.
Native point upload/runtime, controlled foreground FPS, full-quality imagery
and the original multi-platform goal remain open.

Delegation: Cursor9a72d73b supplied the bounded generic queue/tests (121.81s,
completed, no retries); Codex Lagrange01a17cc5 supplied the cross-degree mosaic
producer/tests, reviewed and closed. Coordinator integrated and validated.
