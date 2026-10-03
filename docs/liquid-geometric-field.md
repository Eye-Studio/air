# Geometric Liquid Field Prototype

2026-10-03: separate geometric surface from physical density. This is a bounded
CPU/WGSL numerical prototype, not ordinary browser/native liquid rendering and
not a volume-conserving reconstruction for overlapping neighborhoods.

## Model And Shared Contract

Use the weighted-center construction described in the related-work section of
[Yu and Turk2010](https://faculty.cc.gatech.edu/~turk/my_papers/sph_surfaces.pdf),
not their complete anisotropic method. Each in-support particle contributes
`w=(1-distanceSquared/hSquared)^3`. The field is
`phi=radius-length(weightedMean(p-query))`, positive inside, with empty value
`-h`. Radius is `cbrt(3*particleVolume/(4*pi))`: a continuous isolated sphere has
the authored particle volume independently of physical kernel peak. The field
is NOT a true SDF, normalized density, particle force or completed sheet model.

`engine/water/geometric-field.mjs` owns canonical f32 metrics and a separate
f64 reference. Accumulate relative displacement, not absolute centers: unequal
tiny weights at localx4095 otherwise caused an incorrect field sign. Reject
noncanonical raw specifications and subnormal radius/support. GPU arithmetic
uses exact power-of-two scaling, compensated coordinate subtraction and
squared-support deficit; scale-safe final length avoids physical-unit square
underflow. Positive unrepresentable kernel weights reject rather than disappear
silently. Clamp rounding barriers preserve TwoSum/fma-product residuals against
backend reassociation. Source-level algebra alone did not preserve them on Vulkan.

Verbatim `shaders/compute/liquid-geometric-field.wgsl` uses32B uniform:
control(queryCount,particleCount,maxVisits,0), metric(h,radius,0,0). Seven bindings:
uniform, queriesRO, particlesRO, candidateRW, fouratomicstatusRW, publishedRW,
frozenRO. Query count1..4096, particles0..8192, maxVisits1..8192, product work
<=16777216. All-pairs is diagnostic only; production needs hashed/brick neighbors.
Three separately ordered passes clear, reconstruct, publish. Failure restores
the ENTIRE published allocation if frozen storage covers it, independently of
malformed active count. Normal host rejects insufficient rollback allocation;
explicit observe-only negative GPU witness reports failure without writing.

## Actual Vulkan Evidence

RTX3060Ti Vulkan executes24 cases, including966samples of the actual483-particle
final energy pour. Independent scalar error maximum3.725290298461914e-9m.
Rollback and inactive tails are exact. Cases include isolated/pair/asymmetric,
empty field, translations, scales, tiny-normal metrics, bad metadata/data/budget,
malformed active count and short rollback storage.

Original tiny-metric shader actually returned6.2035e-26 instead of1.2035e-26m.
Power-of-two scaling fixes it. The original default-scale cutoff predicted by
review did NOT fail on this driver; record that distinction. A second witness,
h1m/queryx2^-26/particlex1m, DID fail after source-only compensated arithmetic:
backend erased residual and returned-1 instead of-.3796495m. Clamp barriers fix
the actual value. Successful status flags alone were insufficient to catch it.
An8192coincident-particle neighborhood also drifted1.2516975e-6m with ordinary
accumulation; compensated weight/displacement sums fix it without wider tolerance.

Full907JS tests pass, latest eight focused geometric tests pass, native diagnostic
build and production build pass. Cursor implemented the initial one-file WGSL
in97.681s with no scope violations; Codex Galileo independently reviewed numerical
and publication contracts. Rendering and performance acceptance remain open.

Reproduce:
```text
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-geometric-probe
node native/tools/liquid-geometric-fixture.mjs .air-agents/liquid-geometric.json - .air-agents/glass-energy-pour-results.json
native/target/debug/liquid-geometric-probe.exe shaders/compute/liquid-geometric-field.wgsl .air-agents/liquid-geometric.json .air-agents/liquid-geometric-results.json
node native/tools/liquid-geometric-fixture.mjs .air-agents/liquid-geometric.json .air-agents/liquid-geometric-results.json .air-agents/glass-energy-pour-results.json
```

## Volume Gate Remains Open

Actual3375 GPU nodes on a1mm15cubed grid enclose the isolated occupied volume
in[4.9100507377e-7,5.1237125087e-7]m3 vs target5.12e-7m3. Tight2e-9m3 tolerance
does NOT converge within100000refinements; report the interval/limit, never an
accepted point estimate. Duplicating a coincident particle doubles target mass
but leaves this field unchanged: its occupied fraction is only47.95..50.04percent.
This proves the prototype cannot be accepted as final mass-aware water.

The offline volume oracle now accepts finite signed scalar thresholds, including
zero/negative iso, without adding an offset and changing f32 node values. Its
algorithm is unchanged; analytic signed-plane tests cover the extension.

Next require component/local mass-aware calibration or a different reconstruction
with independent bulk/drop/thin-sheet volume gates, glass/floor contact and
optical-medium semantics. Then actual sparse GPU field/ray integration and
evolving scene images/frame times. No ordinary game, image or FPS change claimed.
