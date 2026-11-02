# Automatic Terrain Polynomial Fragments

## Implementation

Research continuation of b04c3a22, not ordinary/default render admission.

- `engine/terrain/polynomial-relief-parent.mjs` owns the existing global or
  single fine-over-global snapshot. It lists ERP/fine sample-centre knots and
  fade boundaries, and creates a polynomial only for a knot-free rectangle.
  Global polar-cap height branches are represented where the local domain is
  supported. Unsupported composition trees reject explicitly.
- `engine/terrain/polynomial-relief-source.mjs` adds an optional single point
  window, all point-cell knots, fractional fade breakpoints and support edges,
  including repeated longitude wraps. It preflights the Cartesian fragment
  count before constructing output, never returns a partial ready partition.
- `engine/terrain/relief-source-numeric-error.mjs` separates CPU geographic
  coordinate/mixing roundoff policy and the canonical1e-9-grid-node snap policy
  from the ideal polynomial's approximation residual. This is HEURISTIC, not
  formally audited floating arithmetic, libm, or GPU-frame error certification.
- `engine/terrain/polynomial-relief-fragment-mesh.mjs` consumes fragment source
  identity/radius and reserves its numerical allowance INSIDE the unchanged
  positional budget in the shared cooker. The allowance cannot be added after
  acceptance or silently omitted; allowance>=target rejects.
- `tools/check-polynomial-relief-source.mjs` checks actual automatic partitions
  against the canonical scalar field and cooks selected automatic fragments.

North-to-south normalized Y is consistent with NW/NE/SW/SE coefficients and the
mesh cooker. Generation IDs use the existing nonempty string contract. Source
bytes/metadata are detached through canonical snapshot restoration. New source
or query failures do not poison subsequent calls. No IO occurs in the provider.

Queries are continuous unwrapped longitude rectangles <=5degrees, latitude
within[-85,85]. The provider handles global/fine/single-point trees, NOT
interests roots, nested fine stacks or radial camera-moat composition. It does
not erase unsupported layers. maxKnots bounds BOTH axes combined (<=8192), and
maxFragments defaults4096 (hard65536). Full-point262k-style work rejects rather
than expanding the budget. This synchronous preparation API is not a frame hook.

## Real Data And Preserved Failure

Uses authored Everest ETOPO/fine/point data from the preceding receipt,
point3a3b.../CPU packet321686...; NOT the separate game's GPU packet13691c....
Six domains automatically produce53 fragments: point support edge12, two-axis
point fade16, fine knot within point4, fine-parent fade8, global ERP knots4,
longitude seam9. No manually chosen knot-free subrectangles or skipped source
crossings. All six unsplit requests correctly reject the direct patch API.
Area coverage is retained; this is parameter coverage, not crack-free geometry.

4293 scalar checks keep the fixed1e-5m model check, max difference7.75799e-9m.
Point omission changes2322 checks. The whole-point request hits the declared
fragment budget and returns no partial partition.

Initial `report.json` deliberately retains overallFAIL:29 actual-scalar residuals
exceed the ideal polynomial's ~6.7e-9m heuristic margin, though model/ideal
residual checks pass. All29 occur in pure point fragments split by a parent
fine knot. Counterexamples are stored, not discarded or retrospectively PASS.

The separate numerical policy accounts for what the old ideal-only margin did
not: coordinate wrap/scaling (gamma32 operation allowance), scalar mixing
(gamma128), source slope/radius scaling, and explicit point node snapping plus
smoothstep derivative<=1.5. Counts/coverage are a conservative engineering
POLICY, not a formal bound. `arithmeticCertified` and `gpuAdmitted` remain false.
The policy term reaches0.0000309493m in this data; approximation becomes MORE
conservative. Neither1e-5m model check nor0.005m geometry target was widened.

`fragment-mesh-report.json` separately records rawActualBoundFailures29,
the policy, and sampled combined failures0. It retains the unresolved formal
arithmetic limitation: observed PASS does not certify every source input.
Four automatic fine/point-cut meshes reserve that policy inside0.005m;1600
packed barycentric checks have maximum0.000558226m actual position error and
zero observed violations. They are independent fragments, not a joined surface.

`legacy-blend-regression-final.json` reruns the predecessor132fade-fragment and
four-mesh check after the shared-cooker budget change. Both archived real
near/far pure-point mesh positions+indices still match exact hashes.
The common fixture loader now accepts an explicit existing asset root; its
default is unchanged. Reused the real local assets, no downloads or recooking.

## Verification And Remaining Work

Independent Mill implemented parent+tests. Coordinator corrected the initial
generation-type/Y-orientation contract mismatch; dense scalar tests then pass.
Review found a missing allowance-to-mesh connection: fixed with the explicit
fragment-mesh adapter and inside-target reservation tests. No larger tolerance
or budget was used to turn a failing geometric target green.

All15 provider/numeric focused tests pass; the final combined18 tests include
shared mesh reservation, fragment identity and whole-interval longitude
normalization for the provider's +/-540degree domain. Review caught the older
cooker's narrower longitude domain; the adapter now shifts both endpoints
together without changing their parameter orientation or reversing seams.
Full suite recorded separately
in the same evidence directory. No GPU image, pipeline execution, ordinary
browser/native application, shader-startup or whole-frame FPS gate ran here.

Still open: formal/portable numerical enclosure, full global/polar and camera-
moat coverage, conforming inter-fragment geometry, actual GPU field
correspondence, asynchronous world ownership/admission, normals/shadows/native
and complete performance acceptance. Do not confuse knot coverage with joins
or use these fragments as the entire planet. All admission flags remain false;
no production deployment follows this prep-only code. Full original goal is
ACTIVE/incomplete, production FPS is unresolved.

Final source suite3497tests/3439PASS/58skip/0fail76.657s, after longitude-domain
fix and its regression test. Assembly/name checks also PASS, not shader
compilation. No web build/native Cargo invocation was run for
the inactive CPU preparation path. Earlier full runs preceded final review
fixes and are not relabeled as final-source coverage.

```text
node --test tests/polynomial-relief-parent.test.mjs tests/polynomial-relief-source.test.mjs tests/relief-source-numeric-error.test.mjs tests/polynomial-planet-mesh.test.mjs
node tools/check-polynomial-relief-source.mjs <existing-workspace-with-authenticated-assets> <new-report.json>
```
