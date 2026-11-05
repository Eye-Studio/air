# Point Angle Portability And Prefix Screen

## Existing Work And Actual Delta

The previous goal turn completed a real selective native fix and verified public
delivery f5fc94157. This turn returns to browser Earth; it does not rerun that
deployment, the closed4km performance benchmark or old secondary optimizations.

Independent Mill history audit confirms that c2ee5bc6 already has point-core
cone qualification, upper/lower height shells and stable height-relative entry
arithmetic. Its writer refines its own point root. A prefix-only handoff to the
canonical solver appears distinct in the bounded search, but those existing
prerequisites must not be implemented again. The nearby b1fd156af whole-field
residual prefix was rejected because0/108 advanced beyond existing shell entry;
that is not proof against all view-qualified point-prefix variants.

The c2ee/e5fd CPU interval model explicitly widens atan/sqrt by eight f64 ULP
as a heuristic. That was never a complete GPU arithmetic certificate. The
[pinned WGSL2026-10-26 accuracy section](https://www.w3.org/TR/2026/CRD-WGSL-20261026/#floating-point-accuracy)
allows f32 atan2 error4096ULP in its specified normal-input domain, plus the
separate floating-point rounding/flush rules. Actual vendor errors may be much
smaller. A successful image/256 sampled rays cannot substitute for this bound.

## New Reproducible Evidence

`tools/wgsl-point-angle-allowance.mjs` computes an INTRINSIC-ONLY allowance for
positive normal x and nonzero normal signed y intervals. It uses
abs(atan2(y,x))<=min(abs(y)/x,2), inflated f64 division and the next positive
f32 endpoint to choose an upper ULP binade. It adds a minimum-normal allowance
for permitted output flush-to-zero. The positive grid scale is restricted to
normal f32 magnitude through1e9 so the f64 error conversion cannot underflow.
Unsupported intrinsic domains return null, not a fabricated certificate.

`tools/survey-point-angle-allowance.mjs` validates SHA-pinned frame75 source,
5052rays and496B uniforms before reading its owned copies. Its CPU-f64 projection
supplies example arguments, NOT an enclosure of actual GPU arguments. Result:

- Both axes:5052supported origin argument pairs; worst intrinsic allowance
  .049177363515cells versus eight-f64-ULP heuristic1.789062063e-13cells.
- These are allowed-error scales, NOT observed GPU errors or full projection
  errors. The report excludes argument construction, ray generation, frame
  arithmetic, interpolation and derivative uncertainty.
- Whole-window point-height maximum366.5894165m exceeds camera348.3086243m.
  A sphere-entry skip using ONLY that maximum cannot exclude a nonzero initial
  prefix in this captured near-house view: its camera is already inside the
  upper shell. No heavy shader trial for that whole-window-only substitution.

IMPORTANT: c2ee returns view-qualified SUBSET height extrema too. This census
does not compute those extrema and does not reject that different refinement,
the c2ee root method or high-altitude acceleration. Do not generalize this
no-op screen into a closure of all primary-camera methods.

Raw projection and normalized source hashes:
`docs/evidence/point-angle-allowance-20261105.json`.

```text
node --test tests/wgsl-point-angle-allowance.test.mjs tests/point-origin-domain-survey.test.mjs tests/point-height-field-boundary.test.mjs
node tools/survey-point-angle-allowance.mjs <absolute-authentic-frame75-directory> <new-absolute-output-json>
```

Focused24PASS/0FAIL/0SKIP in88.295ms. Tests cover f32/f64 scale distinction,
binade boundaries/sign symmetry, underflow/flush allowance and unsupported
accuracy domains. No new GPU execution, compiler invocation or measured speedup.

## Decision And Limits

Do not default-enable c2ee on its old continuous-model argument or repeat its
already-passed fixed4km gate. A canonical-prefix route needs a complete argument
and composed-field enclosure, source/view/AA ownership, and exclusion of the
canonical acceptance tolerance (historical accepts can precede refined roots).
Its value gate must use actual near-house/subset data, not only high-altitude
or whole-window examples. Root/HDR/moving/total-cost acceptance remains open.

Successor: `point-small-angle-gpu-2026-11-05.md` records the subsequently
implemented tools-only guarded degree7 polynomial and actual NVIDIA gate.
Exactly one captured distance word differs by1.46484375mm; the predeclared
unchanged-word gate failed and timing was not run. Do not implement or rerun
this same proposal from this older screen. Degree9 was not tested, but changing
degree or guard merely to hide that witness is not a justified new method.
Portable composed-error, first-root, HDR and motion acceptance remain open;
closed context/texture gates are separate. No production use is authorized.
No production WGSL/default/source data changed, no new shader or setting added,
and no deployment is justified by this tools-only screen. Publicf5 remains.
