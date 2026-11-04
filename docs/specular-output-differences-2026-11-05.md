# Active Specular Cross-Backend Difference Diagnosis

## New Diagnostic, Unchanged Acceptance

Successor to `specular-ground-attribution-2026-11-04.md`. The native useful-ground
replay still differs from the browser; no zero-tolerance gate was waived. Added
explicit `dump-differences NEW_ABSOLUTE_DIRECTORY` to `specular-replay` so the
actual output differences are retained rather than reported only as a count.
The directory is created exclusively BEFORE GPU creation; each report uses
create_new. Existing paths and unrelated control combinations reject. Normal
modes do not allocate the diagnostic copy or write reports.

The shader, resources, layouts, tile order, input restore, output poison and
exact/nonfinite failure predicate are unchanged. After dispatch/readback, rows
are copied without alignment padding or query bytes, mapping is released, and
the diagnostic analyzes EVERY packed half word. Details are bounded4096, but
counts/bbox/channel/ULP summaries cover the entire image. Nonfinite values become
JSON null in details, never an implicit tolerance. Reports include full expected
and actual SHA-256 values. The process still exits1 for any mismatch/nonfinite.

Kepler owned only `native/src/bin/specular-replay/output_diagnostics.rs` and six
unit tests. Coordinator integrated CLI/readback/file ownership; independent
source review found no issue. Actual `cargo test --offline --manifest-path
native/Cargo.toml --bin specular-replay`:16tests pass,0failed,.11s. No game-window
restart, browser scene reload, security change or new renderer/pipeline feature.

## Actual RTX3060Ti Vulkan Evidence

ONE new diagnostic invocation, not another optimization timing trial:

```text
specular-replay.exe C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc vulkan dump-differences NEW_ABSOLUTE_DIRECTORY
```

Input433945096bytes, SHA256
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Both restored repeats again fail460/1761968half words,422pixels, no nonfinite.
First mismatch540,153/R actual13495 expected13496. Full native output hash BOTH
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`;
browser expected `32880dbe71405dc0dcee203671aba94757452d1df01205d7c33d36e71d3e4b3a`.
Both reports' complete summaries/detail arrays are identical, not only counts.

Channel mismatch counts RGBA:410/24/26/0. Bounding box206,153..755,476.
Finite half-ULP buckets:1=288,2=111,3..7=26,8..31=13,32+=22. Thus the result is
NOT explained by saying every difference is one half rounding step. Example
pixel448,157: R0.95849609375->0.87060546875 (180ULP),
G0.383056640625->0.30224609375 (331ULP),B0.7978515625->0.73046875 (138ULP).
Max absolute error remains0.087890625. These are final-output observations, not
proof of a driver bug, a specific arithmetic cause or the first divergent stage.

Current warm cached pipeline observations13.14/217.34/115.67/166.42/15.40ms,
whole intervals30.114/27.635ms, are NOT cold-start or performance acceptance.
No attempts were made to tune/rerun a rejected shader or reinterpret two samples
as FPS. Headless diagnostic process exited1 as required and is terminal.

Raw reports: `docs/evidence/specular-output-differences-20261105-repeat{0,1}.json`.
Only these small JSON reports are tracked, not the433MB capture.

## Independent Sparse Reconstruction And Primary Classification

New `tools/analyze-specular-output-differences.mjs` validates the original capture,
rejects missing/truncated/duplicate/misindexed/forged differences, checks expected
word identities and independently recomputes ULP distance. It copies the expected
output, applies the complete sparse list and verifies the WHOLE actual SHA-256.
Then it classifies PRIMARY gbuffer inputs, not hypothetical reflected hits.

All422pixels have primary flags0 and sphereId0..30 across20distinct sphere groups;
all have positive reflectivity. There are no primary planet/house/sky pixels in
the mismatch set. This localizes the problem to reflected sphere paths, but does
NOT exclude reflected terrain, sky/Solar, material sampling or ray arithmetic.
Next substantive gate: compare intermediate Prepare/Expand/Lighting/Solar records
at the known worst coordinates across browser/native, finding the first divergent
stage. Do not infer that all primary or terrain rendering is exact from this set.

Independent result: `docs/evidence/specular-output-differences-20261105-primary.json`.
Initial Node analysis used Buffer.slice, sharing and mutating IN-MEMORY expected
bytes; inconsistent capture/expected hashes exposed it. The capture FILE was
never changed and no GPU rerun occurred. Corrected to Uint8Array.from and added
explicit Buffer immutability and full-hash tests. The bad local
primary-inputs.json is not accepted evidence; only the corrected verified result
is tracked. Reuses existing half decoder rather than DataView.getFloat16, which
is not guaranteed by the project's pinned Node22 environment.

Complete Node suite3436/3381passed/55skipped/0failed,77522.1347ms passed BEFORE
the final ULP-consistency/Node22 decoder follow-up. Those latest changes plus
inventory were separately covered by5passing focused tests91.14ms; do not call
the earlier full suite an execution of later source. Diff check passes.

Primary Earth GPU/startup, native browser parity and all original game/world/
water/mobile/XR/store acceptance requirements remain OPEN. No public deployment.
