# Direct Lighting Color Stores (2026-10-10)

Later QA audit: fixed camera/clock did not fix Math.random sphere geometry
and materials. Historical browser timing differences below are raw observations,
not a fully controlled A/B or attributable percentage. Numerical GPU oracles
remain valid. Use seeded QA in docs/specular-color-store-2026-10-10.md.

## Source And Ownership
Shared shaders/webgpu/ray-direct-transport-builder.js emits direct prepare,
lighting and compose for browser/native consumers. Lighting formerly loaded
an entire DirectContinuationPixel and assigned directStageLight's entire result.
The candidate entry writes only parent.leaves[leafIndex].color using the same
directLightLeaf function. No lighting, shadows, optics or quality flag changed.
The unchanged helper is retained as the diagnostic full-record reference.

Prepare still owns the complete record; no zero-clear removal in this change.
Lighting skips sky/ring before reading leaves; ordinary mode shades exactly
leaf0, water mode shades rayCount*2 leaves (one or two primary water rays).
Compose consumes exactly those colors. Base, geometry, weights, Fresnel and
ray counts are untouched by lighting. Per-tile prepare -> lighting -> compose
ordering and immutable scene/uniform snapshots remain mandatory.

Release Hit/record ABI remains816B. RGB writes are12B per consumed leaf at the
WGSL field level, not a guarantee of physical bus traffic or a measured speedup.
The main WIP Hit ABI may differ; all probes below load selected release sources.

## Independent Audit And GPU Evidence
Cursor transport-store-audit-20261010-v1-3ce634d9 completed read-only84.608s,
exit0/no changes/no violations. Audited exact managed release tree, observing
the coordinator's new light entry during its read; identified a further safe
candidate: base-only prepare on sky/ring, full parent overwrite on active modes.
That separate change is NOT implemented here. Audit is not GPU certification.

Main-tree tooling tools/direct-color-store-fixture.mjs loads the selected
tree's source, helpers and water-secondary geometry through
tools/glass-base-store-fixture.mjs. It replaces the fixture lighting entry with
the production entry body, poisons all four stored leaf colors with NaN before
lighting, and retains original WGSL reference and independent CPU reference.
Existing native/tools/direct-continuation-fixture.mjs now accepts explicit
source/graph/water overrides, preserving default diagnostic behavior.

Actual native/target/debug/glass-continuation-probe.exe executed on RTX3060Ti,
NVIDIA617.14/Vulkan. All five pipelines compiled;216 cases PASS. Tiled216cases
PASS over18tiles, view12x18, scratch12240B (15records), including partial edges
and reuse. Executed negative control omitting only color writes FAILS as
required: case18 primary-0-0-0-0 stagedNaN versus expected0.31002, exit1.
Source SHA25157ee5d889add7df13a01d8a250d70900707929ea957c26d399f092501c051.
Files under .air-agents/evidence/direct-color-store-20261010*.json.
Probe binary SHAf13ee0437ee558951ef7264f6f334715f4e3b87ea070ceab46218eac6444f955.
Candidate builder SHAaea7f00580d0d7dccfd6f0ebcaf818bb081fee6977280eb5ef4a973a8f95e2ac.
Fixture JSON SHA26b0374bafdc43f08c29f96a25467f85273a314e7f60c7bf46660f41e6c49d8a;
tiled SHA866358a287f6433401f5fe26a1ae17a858aa820723b1fca3f0cca6c719ec3dfb;
negative SHA9fab6b597f8a73a8015f07745bad986a2257f6e6306c6b715bb9dfd6b0673cac.

```text
node tools/direct-color-store-fixture.mjs <release-root> .air-agents/evidence/<fresh>.json --tiled
native/target/debug/glass-continuation-probe.exe .air-agents/evidence/<fresh>.json
```
Add --negative-control and require nonzero exit. Tools are main-tree WIP;
do not claim standalone release-checkout reproduction has their dependencies.

## Host And Runtime Gates
Two shared source tests cover write ownership, guarded consumers, identical
leaf function/bounds and tile ABI. Two main fixture tests preserve CPU/WGSL
oracles and isolate the negative control. Clean release806tests PASS;
build and11pass assembly checks PASS. Cargo offline gl-native PASS, with
monolithic Naga/SPIR-V only, not native staged runtime parity.

Candidate app.5db1da2622 reached gameplay in same IAB15 on localhost4185,
qa=lab-front&framePerf=1&gpuPassPerf=1. Matched prior glass-only build:
GPU20.64ms, direct8.06-8.13ms. Same output1280x720/pixelScale2 (DOM verified),
internal640x360; fixed24.09.2026 noon, same camera/quality. Candidate first
rolling120samples GPU17.89ms/p9518.35, direct5.77ms/p955.83; later saved snapshot
GPU17.96/p9518.42, direct5.77/p956.03. Glass2.29, specular4.78, glossy4.52ms.
CPU9.70ms, packet4.90ms in saved snapshot. Console errors[].
Screenshot .air-agents/evidence/lab-direct-color-store-20261010.png and AX text
saved. Visual comparison against lab-glass-base-store-20261010.png shows same
opaque rear astronaut/floor/reflected spheres; no front/visor or low-angle gate.
QA's cumulative300frame summary is NOT GPU timing; use rolling timestamp data.
About13% local GPU frame reduction, with no lowered settings. Not M4/100FPS,
full water optics, native staged parity or all-scene acceptance. Long cold
shader compilation remains a separate unresolved startup defect.
Public remains verified1effe11 until a subsequent shipment is verified.
Full project, M4, native, front/low-angle character and water gates remain open.
