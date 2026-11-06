# Exact Relief Longitude Wrap Fast Path

## Source-Driven Candidate

The short Nsight export in docs/nsight-short-shaders-2026-11-06.md associates
108323 of743266 Expand samples (14.57%) with globalReliefWrapX via SPIR-V
function names and preceding OpLine. Two signed-remainder rows account for
104288 samples. These are syntactic sample associations, not wall-time or a
promised recoverable speedup. Separate pipeline Unattributed samples excluded.

The ORIGINAL capture already contains the seam-safe single-remainder helper
from9f78af7af, not the old negative-remainder/double-modulo implementation.
`tools/relief-wrap-capture.mjs` changes only this helper in three source-SHA-pinned
Expand/Lighting/Solar modules. Other functions, float arithmetic, source buffers,
entry points, settings, grouped passes, tile order and384Brecord ABI are exact.
Capture SHA `b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d`.

Inserted guard before the UNCHANGED original fallback:

```wgsl
if (width > 0) {
  if (cx >= 0) {
    if (cx < width) { return cx; }
    let next = cx - width;
    if (next < width) { return next; }
  } else if (cx >= -width) {
    return cx + width;
  }
}
```

## Exact Integer Argument

For positive signed-i32 widthw, w<=MAX: nonnegativecx<w is already the remainder.
For cx>=w, cx-w lies[0,MAX-1], so no overflow; it is returned only if<w.
For negativecx>=-w, -w is representable and cx+w lies[0,w-1], including0 at-w.
All other cases retain the original body. There -1-cx lies[0,MAX] even forMIN;
width-1-itsNonnegativeRemainder lies[0,w-1]. No2*w or-cx computation is inserted.
For nonpositive width the guard is false and original behavior is untouched,
without asserting that original invalid-width inputs are meaningful.

Independent Codex review confirmed the case proof. Seven tests exercise exact
exported source, 100000deterministic broadi32 pairs against BigInt oracle, checked
intermediate i32 arithmetic, extrema/seams, guarded fallback, source pins and
reinjection rejection, actual full metadata/payload/schedule preservation.
Capture-dependent tests skip only when original217 artifact is absent; all ran
on this host. This integer identity does NOT depend on new F32/trig tolerances,
sampled terrain containment or smaller tracing budgets.

## Verification And Shared Integration

Actual Naga compilation of all5candidate modules PASS. Vulkan and DX12 two-draw
smokes ran real pipelines and retain each backend's native output identity:
Vulkan6b935978.../460originalbrowserdiff/max0.087890625; DX12e3aa17e0.../323diff/
max0.0009765625. Zero nonfinite. Strictchildexit1 remains; no tolerance waived.
Same original217 input/executable hashes as docs/nsight-short-shaders-2026-11-06.md.

Vulkan sameEXE A/B/A20draws/arm,16reheat,first4excluded:

| Arm | Median ms | p95 ms |
| --- | ---: | ---: |
| Before | 20.456032 | 21.062208 |
| Candidate | 19.010976 | 20.244160 |
| After | 20.578208 | 21.453472 |

Vulkan gate PASS:7.06..7.62% versus BOTH controls. All60nativeoutputs identical.
DX12 same-method gate also PASS: before16.459264/p9516.837632ms,
candidate15.385600/p9515.638528ms, after16.459776/p9517.548288ms. Gain6.52..6.53%
against BOTH controls; all60DX12nativeoutputs preserve their own baseline hash.
No repeated parameter/threshold sweep was performed. Raw six-arm logs and
generated stats live in docs/evidence/relief-wrap-20261106/.

The proven guard is integrated in ONE shared generator,
`shaders/webgpu/global-relief.js::globalReliefWrapX`, used by browser/native
assembly. No duplicate backend-specific algorithm or feature/ABI change.
`tests/global-relief-seam-wrap.test.mjs` checks actual generated body against the
measured guard plus exact old fallback, broadened extrema and zero remainder
calls in the admitted neighbor domain. An initial test wrongly included2*width
forwidth1; corrected the test to the actual[-width,2*width) guard domain, not the
implementation. General identity still covers all signed inputs/positivewidths.

Browser visual/FPS, other captures, whole-frame speed, public delivery and NVIDIA
shader startup remain open requirements. Subsequent exact public delivery is
verified in docs/relief-wrap-release-2026-11-06.md, not a browser FPS acceptance.
Do not infer first cold-draw timing or compileWallMs from reheated cost results.

Final55targeted Node testsPASS/0skips, sharedpassassemblyPASS. `npm run build`
PASS155.8s including existing data preparation/asset-copy work; generated dist
reports previousHEAD plus localchanges, not a public release. Offline
`cargo check --manifest-path native/Cargo.toml --bin gl-native` PASS14.59s with
existing warnings, using the existing target directory. Neither build check is
browser/runtime acceptance. All owned profiling/replay/build sessions ended.
