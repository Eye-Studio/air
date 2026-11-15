# Uncovered terrain fallback row attribution

Status: terrain-only diagnostic, not a production optimization or FPS acceptance.
The full-RHI non-acceptance and original goal remain unchanged.

`tools/helpers/seeded-fallback-bands.mjs` observes the actual successful fallback
pipeline, then creates three variants with ONLY a pixel-row guard inserted
before seed decoding. Source, bindings, camera and canonical intersection body
remain unchanged. Rows partition [0,64), [64,128), [128,320) without gaps or
overlap. The owner is unchanged; its fallback dispatch is replayed through all
three variants, with separate timestampable passes. These extra boundaries and
specialized guards change scheduling: split durations are NOT additive estimates
of the previous combined pass or full frame.

## GPU Result

D3D12 child21316 exits0 after76747.4404ms whole-process time, no errors or
deadline expiry. Same90second process cap. All four output buffers, including
uncovered fallback, retain the previous frustum result exactly. Three executed
WGSL variants also compile in native Naga. This is compilation, not native runtime.

24alternating measured pairs after8warm pairs give median compute ms:
canonical4.390912, covered .065536, upper band3.604480, horizon band3.342336,
lower band0. Timestamp quantization remains visible; zero is not zero work.
The split sum exceeds the prior combined-pass measurement, so no speed ratio
or summed-cost claim is accepted. The useful result is spatial attribution:
lower rows do essentially no fallback work; expensive work is in the upper half.

Retained canonical/seeded raw data clarifies what those bands contain:

| Rows | Changed primary pixels | Unchanged negative result | Unchanged positive hit |
| --- | ---: | ---: | ---: |
| 0-63 | 0 | 31684 | 1084 |
| 64-127 | 15169 | 1 | 17598 |
| 128-319 | 98304 | 0 | 0 |

Upper-band positive hits have median5369.826m/max8723.003m. Horizon unchanged
hits have median1311.794m/max4592.781m. Changed pixels are a raw G-buffer
difference count, not an independently recorded admission mask. Negative
canonical results are NOT automatically a certified empty-sky cohort: previous
bounded root diagnostics contained one exhausted ray outside tile coverage.

Next: isolate negative-result versus distant-positive rays, preserving full
source/range and unresolved semantics. Do not assume all upper-band cost is
sky, replace negatives with clear, lower iteration limits, or rerun these same
bands unchanged. The bounded local raster does not cover the expensive far work.

## Evidence

Archive `docs/evidence/seeded-fallback-bands-20261115.zip`, SHA256
`0833fed59edb4f8be90cf8acf667333f920ba6144ad11584fa0b129c1481e6ca`.
Explicit checked parent references retain canonical/source/field bytes; new
guarded modules, observer, u64 timestamps and outputs are archived. Six band
unit/raw/source/Naga tests plus earlier attribution and output tests pass.
Objects remain disabled and texture inputs white; no ordinary Rocket claim.
