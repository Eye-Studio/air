# Directional Point-Support Qualification

## Question And Result

Some retained atmospheric Sun roots exhaust 1024 steps because point-support
reach remains metre-scale while the parent field increases. See
`docs/solar-root-arguments-2026-11-07.md`. This investigation asks whether an
entire ray interval stays outside point longitude support, rather than adding
another spatial distance, prefix skip, cache or materialized query pass.

`tools/point-meridian-qualification.mjs` evaluates a REAL-affine model in CPU
F64. It is not exact arithmetic or a rounded-WGSL enclosure. For canonical
`pointHeightCoordinate`, longitude depends on `atan2(x,h)`, with
`h = c*z - s*y`. In the ideal affine model both x and h are affine in ray T.
While h remains positive, the derivative sign is the constant numerator
`h0*xd - x0*hd`; endpoint angles therefore bound the model longitude interval.
Nonpositive h at either endpoint is deliberately unresolved. An initial
sentinel or one outside coordinate cannot authorize skipping later support.

Actual retained input results:

| Pixel | Initial model longitude cell | Derivative numerator | Model classification |
| --- | ---: | ---: | --- |
| 236,256 | 132.995030743 | -3892.001147 | Unresolved: interval includes support |
| 559,453 | -0.150637065 | -406.061313 | West no-entry in F64 model only |

Both model h endpoints are positive over the supplied [.01, f32(1e12)] range.
The first root is not covered by a longitude-only shortcut. The second provides
a concrete candidate for a future rounded whole-interval point-exclusion proof,
not an admitted optimization. Excluding point support NEVER excludes regional
fine or parent terrain and does not by itself authorize a miss.

## Provenance

`docs/evidence/point-meridian-qualification-20261107/inputs.json` preserves exact
128-byte frame words, descriptor offset and hashes. Positional reads from both
the current-source `bedb82a5...` capture and historical argument-source `b223...`
capture returned the same frame SHA `2bdcf691...`. Root arguments come from the
previous actual GPU observation's verified 176-byte export, not reconstructed
decimal values. This comparison only establishes the recorded frame identity;
it is not a new live frame, GPU coordinate observation or all-source certificate.

The tests verify frame hash and the original argument evidence manifest, then
recompute both results. Synthetic cases include outside-then-enters, negative
horizon followed by valid support, east/west, finite point intervals, negative
zero, sparse/non-F32/shared inputs, bounds and caller ownership.
The expanded focused run passed 75 checks, zero failures/skips, including the
prior cache, current-source, bank and retained evidence regressions. No GPU
dispatch was made in this qualification.

```text
node --test tests/point-meridian-qualification.test.mjs tests/solar-root-arguments-evidence.test.mjs
```

## Admission Boundary

Independent source review confirmed this differs from the existing spatial
point/fine distance and Solar-prefix experiments, but identified the missing
proof: actual position construction, subtraction, dots, h arithmetic, atan2
and grid conversion are rounded, not the exact affine model. A new certificate
must bound them over the WHOLE remaining root interval with outward margins,
including horizon transitions. Sampling endpoints in the current shader is not
sufficient proof. WGSL permits f32 atan2 error up to 4096 ULP within its stated
normal-input domain; outside that domain the same finite guarantee cannot be
assumed. See the [2026-11-06 WGSL accuracy table](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy).

Keep the canonical support cap and fallback. No shader candidate, lowered
quality/budget, new GPU allocation, compiler job or production activation was
created. The tool always returns `canRejectRay:false`,
`portableWgslCertificate:false`, `performanceAccepted:false`. Even a successful
point-exclusion proof still needs field/root/image correctness and complete
component cost gates. Full ordinary Earth/FPS and all original goals remain open.
