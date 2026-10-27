# Point DEM Preparation Contract

## Scope And Source

Previous goal turn was PROGRESS: maina80c8b4d promoted and normal release
40466452787 started; metadata replacement was repaired. That exact run remains
IN_PROGRESS at Build & push frontend. Do NOT restart it. This new source work
is on the work branch only and does not change the frozen release.

[Official product handbook, section1.2](https://dataspace.copernicus.eu/sites/default/files/media/files/2024-06/geo1988-copernicusdem-spe-002_producthandbook_i5.0.pdf)
confirms geographic WGS84, EGM2008/EPSG3855 metre heights and point-oriented
DGED grids. The [provider readme](https://copernicus-dem-30m.s3.amazonaws.com/readme.html)
describes edge removal and latitude-dependent posting. The
[product page](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)
distinguishes DSM from bare terrain and provides publication attribution rules.
Full licence/attribution gate remains required before shipping adapted data;
these research assets are excluded from public packages and Docker contexts.

## Implementation

engine/terrain/copernicus-source.mjs is pure: canonical30/90m addressing,
north-inclusive/west-inclusive point ownership after shared-edge removal,
horizontal wrap, south-pole null, validated float32 point raster metadata and
bilinear sampling WITHOUT WorldCover's half-pixel offset. Source dimensions
may be non-square. Neighbor-required queries return null rather than clamping;
missing decoded halo throws. Declared nodata stays missing; valid zero survives.
Address construction is not source availability or complete polar coverage.

tools/prepare-copernicus-window.mjs prepares an arbitrary bounded native source
window (odd3..1025, default513), not a region-specific runtime demo. It uses
verified immutable ranges,32MiB/128requests/120s budgets, source geometry checks,
explicit little-endian float32 output, min/max/adjacent-step bounds, pinned
SHA and immutable identity/provenance receipts. No zero-filling missing land.
The source read is base-level only: averaged point-grid overviews require
separate alignment validation, unlike PixelIsArea WorldCover overviews.
Keep one writer per source directory. This offline entrypoint does not acquire
a cross-process source lock; do not run overlapping preparations concurrently.

Cross-degree/halo assembly is NOT implemented by this preparation entrypoint:
an intersecting window fails explicitly; the eventual world host must acquire
neighbors or retain the real parent. No claim of all-region streaming yet.
This limitation must not become a redefinition of the whole-planet requirement.

Permanent paths: assets/world/terrain/copernicus-dem-{30|90}m/source/<short-id>
and windows/<source-id>/<x>-<y>-<size>.bin/.json. Reuses the discovery ranges.
An earlier experimental assets/world/terrain/copernicus-dem tree is retained,
not active or disposable. Preserve all permanent data before archival. Runtime
allowlist rejects these assets; Docker ignores both research root variants.

## Executed Evidence

Independent Codex Kierkegaard01a17c47 added source tests and found NaN posting
accepted by the original tolerance comparison. Fixed explicit finite checks,
strict model type and nodata validation; reviewed/closed worker.61source tests
now pass, plus raw-window/packaging controls. Initial exact posting comparison
also exposed a one-ULP metadata difference; tests use2ULP tolerance, not a
half-pixel/geographic tolerance. Real pixel coordinates remain point-correct.

Actual513x513 windows,1052676B each, evidence in the discovery directory:
- Alps46.5/9.5: SHA3ba151ea24fc682662c4afb92112403b8598c0642c43c47599c11c59036af515,
  heights1232.162..3299.386m, largest adjacent deltas88.186/79.507m.
- Moscow55.75/37.62: SHA7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a,
  heights111.107..242.055m, non-square posting, deltas38.094/32.785m.
Read-only tests pin raw SHA, every value/min/max, adjacent deltas and exact
center sampling. Missing permanent windows are explicit skips on other hosts.
Alps resume: identical SHA,0range requests/0transferred bytes,9971144cached
bytes served to the decoder; HEAD identity revalidation still occurs.
Full Node1918PASS/15skip/1933total37.641s, then12focused packing/provenance
controls after adding explicit research-asset exclusion test. No GPU/physics/
native/image/FPS acceptance is implied by source preparation.

## Required Integration

Current fine-relief GPU layout encodes a602sample/10degree/60arcsecond field.
Do NOT put these point data into that buffer with the old10800 scale. Need a
shared descriptor for point origin, separate longitude/latitude posting,
extent/blend/gradient bounds, actor/camera ownership and body/datum. CPU/Jolt,
WGSL and native consumers must agree before enabling it. New samples replace
the radial field; never add a floating quad. Preserve original full goal gates.

Precision/performance are separate gates. Subtracting large absolute f32 angles
at1arcsecond posting can lose sub-metre detail. A proposed (NOT implemented)
camera-relative patch-frame mapping can avoid that: let x/east,y/north,z/up
include radius only in z; for patch latitude phi, set h0=cos(phi)*z-sin(phi)*y,
dH=x*x/(sqrt(h0*h0+x*x)+h0). Then deltaLon=atan2(x,h0),
deltaLat=atan2(y-sin(phi)*dH,z+cos(phi)*dH), valid in the local non-polar domain.
This proposal assumes Air's declared spherical body, not a WGS84 ellipsoid.
Derive anchor/UV phase in f64 before f32 conversion. Requires independent f32
oracle/GPU tests, not assumption. Also avoid a steep tiny patch inflating the
trace bound for every ray across the whole planet: spatial field admission/
hierarchical bounds and real cost evidence are required before default use.

Follow-up: this mapping and shared point-grid contract are now implemented
and actual GPU144cases verified; see docs/point-height-field-2026-10-27.md.
The paragraph above records the initial proposal. Ordinary radial-field v3,
Jolt/native/public activation is still not implemented by that numeric milestone.
