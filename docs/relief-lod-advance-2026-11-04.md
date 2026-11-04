# Conditional Forward Step For Uncertain Terrain Fields

## Implementation And Preconditions

`engine/terrain/relief-lod-advance.mjs:reliefLodAdvance` is the frozen CPU
reference. `shaders/webgpu/relief-lod-advance.mjs:createReliefLodAdvanceWGSL`
emits the binding-free GPU primitive. Neither is installed in production roots.
They are not another retry of the closed signed-monotone root optimization.

All inputs are explicit: an interval for radial HEIGHT `r-R` (not geocentric
radius), height estimate/error, same-target field Lipschitz upper bound, ray
speed upper bound, remaining ray parameter and valid-domain parameter caps.
The slope/error/domain contracts must apply to the SAME target geometry. A
coarse L must not silently be paired with a canonical field interval. The domain
cap must not exceed the segment over which those contracts are valid; competing
objects and source/generation ownership remain the caller's responsibility.

Finite radial endpoints/estimate have magnitude <=2^60, nonnegative error/caps
are <=2^60, L is in[1,1e6], speed in[2^-20,1e6]. Powers-of-two limits avoid
different CPU/F32 classification at rounded decimal thresholds. A guard
`32*2^-23*(abs(radialMin)+abs(radialMax)+abs(height)+error+1)` expands the signed
field interval. Only a STRICTLY positive lower field permits progress:
`min(lower/(L*speed)*(1-64*2^-23), remainingCap, domainCap)`.

Outputs are invalid, uncertain, or positive advance; NEVER hit or miss.
Inside, zero-spanning and touching intervals stay uncertain. Zero caps and
subnormal progress also stay uncertain to avoid relying on FTZ behavior.
Caps and speed refer to the same ray parameter used in `origin+t*direction`;
for a nonunit direction this increment is not physical arclength.
GPU statuses are0invalid/1uncertain/2advance. These arithmetic guards are not
certification of the upstream world-to-geographic/radial/sampling error profile.
Uncertainty requires refinement/fallback, not an invisible surface or a hit.

## Evidence

Independent Hypatia authored nine CPU tests, including2400 seeded analytic
sphere/plane first-root cases with bounded input errors and nonunit directions.
They verify no accepted progress crosses the analytic root, plus caps, inside/
touch handling, immutability, finite limits and FTZ threshold. Coordinator added
two shader-generation contract tests. The retained31file suite passes206tests,
no skips/TODOs (7981.2359ms observed). This is conditional math/source evidence,
not full-terrain first-crossing or runtime proof.

Reproduce the NEW Vulkan arithmetic gate:

```text
node tools/relief-lod-advance-fixture.mjs <new-absolute-directory>
relief-lod-sampler-probe.exe <directory>/distance.json
relief-lod-sampler-probe.exe <directory>/status.json
```

Run both negativeControls from `inputs.json`; both MUST fail. The native probe
now recognizes explicit `air-relief-lod-advance-probe-v1` as the existing bounded
F32 scalar ABI, without changing old u32/geographic schemas. Parameter records
are eight floats, NOT terrain packets. Offline probe rebuild passes in10.25s;
legacy normalized-ABI compatibility spot-check150/150 still passes.

RTX3060Ti/Vulkan/NVIDIA617.42:841 input records, both distance and status cases
pass with zero mismatches/uncaptured errors. Classification is684advance,
124uncertain,33invalid. Positive distance acceptance windows are below the
unrounded scalar clearance/caps; active exact F32 caps use zero tolerance.
Largest absolute CPU-reference deviation0.436687m occurs in the large-range
synthetic numeric set, not a rendered contact or an FPS measurement.
An `abs(lower)` inside-step variant fails121status records; omission of the
ray-speed factor fails612distance records. Not every mutant mismatch is an
overstep: the controls detect incorrect behavior, not universal bug coverage.
Tracked reports/identities: `docs/evidence/relief-lod-advance-20261104.json`.
Final reproducible inputs: `.lod-advance-final-20261104/`.

## Next Runtime Gate

No production root, RHI, image, default or deployment changed. Next wire actual
world/radial/geographic error producers and a source/generation-owned caller,
with explicit unsupported/unknown fallback, before consuming this step in the
renderer. Do not mark the engineering sampler policy as universal certification.
Then test actual first-crossing/competition, images, moving view and full-frame
cost. No further unchanged raw/normal/monotone-root experiment is justified by
this isolated primitive. Canonical actor/Jolt and point/dual fields remain intact.
