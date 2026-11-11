# Stellar Storage Fixture

This isolated diagnostic is separate from the primary atmosphere error-budget
candidate. It does not edit production stars, exposure, formats or policies.

## Method

`tools/stellar-storage-gpu.mjs` loads the selected renderer from
`.air-agents/indirect-release-20261109`. The actual manifest runtime provider
selects `radiometric-v2`. The fixture extracts unchanged `starHash`,
`getStarField`, solar constants and `displayTransfer`; source SHA256 identities
and executed WGSL are retained with each run.

Sixteen deterministic GPU-hash searches find bright star centers, inverse-map
their angular coordinates to unit directions and execute actual getStarField.
Every even pixel must have nonzero RGB; every adjacent odd pixel is an explicit
star-free control. This avoids mostly empty random-sky evidence and CPU/GPU sin
hash disagreement. Directions and search-success flags are read back.

The F32 storage-buffer control is compared with actual rgba16float write/read,
a second half storage copy, real clamp-to-edge linear texture sampling at a
quarter-pixel offset (75/25 interpolation), and another half storage write.
Exposure 1 and 160 each write another half target before the actual display
transfer. Raw half texture bytes, expanded F32 reads, F32 controls, CPU references,
all executed shaders and finite-output assertions are retained. Filtering
intentionally spills into neighboring blank pixels; the final clamped blank
remains zero.

The CPU nearest-even binary16 reference explicitly distinguishes preserved
subnormals from flush-to-zero at each half conversion. An isolated star peak
around 2.31e-5 is representable but subnormal (minimum normal 2^-14, minimum
subnormal 2^-24). The fixture reports distances to both references rather than
assuming that a driver either preserves or flushes them. The F32 control uses
manual matching interpolation, not a claim of filterable rgba32float support.

## Commands And Status

CPU/source checks:

```text
node --test tests/stellar-storage-fixture.test.mjs
```

GPU invocation, only after coordinator releases exclusive GPU ownership:

```text
node tools/stellar-storage-gpu.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js .air-agents/stellar-storage-20261111
```

One owned D3D12 hardware-adapter run, internal 90-second deadline, no retries.
Use a fresh destination. No browser, tabs or protection settings are changed.
Coordinator released the GPU slot after its atmosphere microfixture. One run
of the command above terminated exit1 in about0.4seconds: seed WGSL compilation
failed before any dispatch. RTX3060Ti/D3D12, three resources destroyed, device
released, no retry. Artifacts are in `.air-agents/stellar-storage-20261111/`:
`source-identity.json`, `seed.wgsl`, `report.json`. No storage measurements exist.

Post-failure source review identified the fixture's WGSL identifier `target`
(a reserved word); it is now `outputTex` in seed and stage generators. This is
a source correction, NOT GPU qualification. Initial diagnostics unfortunately
serialized GPUCompilationMessage objects without their message fields; the
runner now retains explicit message/type/line JSON for future runs. A new run
requires coordinator authorization and a fresh destination; no automatic retry
was performed. CPU/source tests pass3/3; `node --check` passes the runner.

## Offline Authentication Of Coordinator Capture

The coordinator subsequently ran the source-fixed fixture, retained under
`.air-agents/stellar-storage-fixed-20261111/`. All stages executed on
RTX3060Ti/D3D12 (driver32.0.16.2114),32 resources were destroyed. The original
report remains `passed:false`: its RNE/FTZ-only display assertion failed at
exposure160. No files in either GPU capture were changed and no GPU was rerun
for this analysis. Compilation records contain no errors; the failed final CPU
assertion prevented the runner from reaching its final validation-scope pop.

```text
node tools/analyze-stellar-storage.mjs .air-agents/stellar-storage-fixed-20261111 .air-agents/stellar-storage-analysis-final-20261111
```

The offline report retains SHA256 identities of input artifacts, selected-source
hashes, adapter and scope. It compares retained WGSL exactly with generated
seed/stage/control source, checks compilation records, authenticates all five
raw binary16 textures against their expanded F32 readbacks bit-exactly, checks
finite outputs, unit directions, all16 bright centers and star-free controls.
It recomputes (and preserves) the original RNE/FTZ references without repinning
or changing the original2e-4 gate. That failed gate remains failed; this separate
offline authentication uses exact stage quantization and the original2e-6
F32/display arithmetic allowance, not a widened display threshold.

Additional explicit models are RTZ and RTZ stores with nearest/upward-tie
filtering. The [official WebGPU CTS quantization helper](https://gpuweb.github.io/cts/docs/tsdoc/functions/webgpu_util_math.correctlyRoundedF16.html)
allows either neighboring quantization for in-range nonrepresentable values
and treats subnormal flushing separately. RNE alone is not a portable oracle.

Observed stage results (128RGBA components per texture):

| Stage | Exact RTZ | Exact RNE | Nonzero RGB | Nonzero Subnormal RGB |
| --- | ---: | ---: | ---: | ---: |
| Initial half store | 128 | 100 | 48 | 48 |
| Half copy | 128 | 128 | 48 | 48 |
| Linear filter + half store | 78 | 116 | 93 | 93 |
| Exposure1 half store | 128 | 128 | 93 | 93 |
| Exposure160 half store | 128 | 128 | 93 | 0 |

The initial store's28 RNE disagreements match RTZ exactly. Filter output matches
nearest with upward ties128/128, NOT a uniform RTZ pipeline. Exposure products
here are already half-representable, so those stages cannot distinguish rounding
modes. These are empirical stage classifications, not a generic hardware rule.

| Exposure | Maximum Display | Maximum8bit | Nonzero8bit RGB | Max Difference From F32 Control |
| --- | ---: | ---: | ---: | ---: |
| 1 | .006782576 | 2 | 93 | .00001356681 |
| 160 | .068020016 | 17 | 93 | .00013612956 |

The mixed model's maximum display differences are4.99e-9 and2.53e-8. All48
initial stellar components survive as subnormals; filtered spill explains93
nonzero components. No total stellar-energy loss or FTZ is observed in this
3060Ti capture. Exposure1 remains extremely faint; this is not a scene screenshot
or proof of perceived star visibility. Six CPU/source tests pass, one optional
Naga validation test is skipped without AIR_WGSL_VALIDATOR.

## Bounded Orbit Meter Inspection

Selected `env/browser/app.js:2609` uses GPU metering only when autoISO is enabled
and a reading is younger than3seconds. Target exposure is clamped .02..160 from
`.24 / exposureSceneLuma`; this is not a fixed orbital exposure160.
`rhi/exposure-meter.mjs:18` enables black-tail rejection. Each8x8 sample group
excludes luminance below max(1e-8,1% of its peak), then accepted luminance is
clamped to at least1e-4 for its logarithm. Stars around1e-5 are therefore excluded
if their group contains geometry brighter than about1e-3, while empty groups
may contribute no samples. Metering can be dominated by the illuminated ring or
planet rather than space. This is a concrete policy mechanism, not a measured
cause in the user's frame.

When readings are absent/stale, `estimateCameraSceneLuminance` at app.js:1986
retains direct daylight terms even as its atmosphere term fades with altitude,
and adds another daylight term above90km. For full Sun, open sky, local Sun
height1 and vacuum altitude, it estimates .004+.9+.08=.984, giving target exposure
about.244, even looking away from the Sun (forward affects openness, not these
solar terms). This fallback can suppress stars without half-float loss. Existing
fixture exposure160 is not certification of that camera policy. Actual orbital
meter samples, selected exposure and final frame remain the next visual gates;
no production exposure or stellar changes are proposed here.

## Limits

Tracked archive `docs/evidence/stellar-storage-20261111/captures.zip` retains
the failed seed run, source-fixed GPU run with its original failed RNE-only
summary, all raw stage bytes/WGSL and separate offline authentication report.
29044bytes, SHA2561611d97f17285c4493cb69ba66c1dbd53f52d0462be1a58d75b364590b510e1e.
Extract it to a fresh directory and pass its `stellar-storage-fixed-20261111`
child to the offline analyzer above; do not overwrite existing captures.

This tests the relevant storage formats and operations, not the whole production
frame graph: no real orbit geometry, atmospheric transmission, glass, temporal
history, metering feedback, UI, viewport PSF or native window. It cannot establish
the user's visual cause, a performance improvement or a production fix. A failed
comparison is evidence to inspect, not permission to boost stars, widen production
textures or relax thresholds. Production contract changes remain coordinator-owned.
