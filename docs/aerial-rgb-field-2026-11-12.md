# RGB Aerial Field ABI Repair

## Implementation

`shaders/webgpu/ray-aerial-field.js` authenticates either exact raw or exact
runtime-provider canonical atmosphere. RGB transport stays typed throughout:
scatter and transmission are never reduced to a scalar opacity. The producer
stores scatter.xyz/validity at (2*coarseX, coarseY), transmission.xyz in the
adjacent texel. An invalid marker is written before every eligibility return;
resolve never reads stale transmission when the marker rejects reuse.

`rhi/webgpu-aerial-field.js` allocates rgba32float at2*ceil(targetW/2) byceil(H/2)
with existing binding10 and 2D view contract. It checks actual device texture
limits before allocation/encoder work. Sequential view ownership, resize and
producer-before-resolve ordering are unchanged. Legacy raw packing still uses
its original first-half coordinates (unused extra storage); no legacy math change.

RGB homogeneous length correction is channelwise T'=T^ratio and
S'=S*(1-T')/(1-T). Stable fifth-order1-exp(-x) handles small optical depth;
zero/one transmission, zero length and identity ratio have explicit limits.
Opacity ratio is evaluated before scatter multiplication. Producer transport and
rescaled output must have finite nonnegative scatter and transmission in[0,1].
Failure takes the single canonical per-pixel fallback, without duplicating the
large integration call graph. These are numerical safeguards, not a spatial
visibility or radiance-error certificate.

## Verification

69 focused tests:67PASS/2optional Naga skips in the combined invocation.
Separately7runtime/owner tests PASS with actual Naga enabled, including16 full/
stage-pruned runtime modules (global relief and cloud variants). Source checks
preserve canonical integration, terrain field and intersection function bodies.
Browser ESM bundles pass without warnings. Independent review found overflow
publication risk, now fixed by post-rescale validation/single fallback; final
review found no remaining concrete defect.

Actual RTX3060Ti/D3D12 pipeline operations:
- Producer14.509s; current source SHA256
  3e6b84aca4561eae431ef54467fc142c218d8a3e76016c53de83648e57989717.
- Final resolve14.715s; current source SHA256
  014bf178924fbf15ddc5f4821ef0b0a43ccbae839cdd699345bc3c77cb98a431.
-30isolated RGB storage/rescaler cases, including unequal channel transmission,
  zero/one transmission and zero/half/identity/longer lengths, PASS. Maximum error
  2.6944500897e-7 under the predeclared2e-6*max(1,abs(expected)) threshold;0errors.
Current generated producer/resolve were independently compared byte-for-byte
with those actually compiled source files after the final edit.

One original harness run remains FAILED: both field pipelines compiled, but its
isolated function named read shadowed WGSL's storage access mode, producing a
cyclic dependency error. Renamed readTransport, then ran storage-only; no large
unchanged pipeline rerun. Review subsequently found overflow validation missing;
changed resolve and rescaler were run explicitly in resolve-and-storage mode.
Producer was not rerun. All three owner sessions are terminal, devices destroyed.

Retained original reports, exact executed WGSL, provenance and storage samples:
docs/evidence/aerial-rgb-transport-20261112/gpu.zip,111583bytes, SHA256
64eaff71adc736a5dc21930bc158b64cc42756011eda9b7e05f6b827d932c229.
Reproduction: tools/aerial-rgb-transport-gpu.mjs <dawn/index.js> <fresh-output>
[full|storage-only|resolve-and-storage],180s bounded owner, no browser changes.

## Open Gates

Not deployed; rootdist and user tabs unchanged. Actual field pipeline creation
and isolated storage do NOT establish full producer/resolve dispatch correctness,
Rocket/v4 shadow-boundary HDR/image accuracy, paired whole-frame cost or ordinary
startup/FPS. Existing 2x2 depth/normal gates are not visibility certificates.
Do not remove Rocket exclusion or promote default Earth RGB reuse until those
consumer gates pass. Historical scalar Earth acceptance cannot substitute.
