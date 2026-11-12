# Parent Coordinate Reference Motion

Implementation: `engine/world/parent-reference-coordinate-motion.mjs`.
Shared exact-reference jet operations: `engine/world/reference-interval-jet.mjs`.
The point coordinate module now imports these same operations without changing
its formulas. Canonical source is `globalReliefDirection` and
`globalReliefLatLon` in `shaders/webgpu/global-relief.js`.

The parent reference differentiates both normalizations, longitude atan2 and
latitude asin over the outward-F32 parameter bracket. It requires positive
normalized Z and strict nonpolar Y over the entire interval. The rounded-F32
degree multiplier defines the chosen smooth reference, not the error behavior
of every WGSL implementation. Longitude and raw ERP row rates are returned;
clamped row, polar interpolation and height sampling are not certified.

The existing GPU coordinate enclosure and its UNKNOWN status are retained
separately. This CPU-only module is not enabled in runtime rendering and does
not establish first-hit correctness, normal quality or frame-rate improvement.

Verification: `node --test tests/parent-reference-coordinate-motion.test.mjs
tests/point-reference-coordinate-motion.test.mjs
tests/point-sample-reference-motion.test.mjs
tests/point-actor-mask-reference-motion.test.mjs` passed all 22 tests.
New controls cover 101 independently evaluated analytic ray points, zero-angle
GPU uncertainty, invalid domains and zero velocity. Independent formula review
by Popper found no formula issue, and required the reference/GPU distinction
and original source grouping to remain explicit.

Next: parent sampled height/blend rates and composed-field error, followed by
source-owned first-root and normal acceptance. No new GPU run or deployment.

## Primary Sample Followup

`engine/world/parent-sample-reference-motion.mjs` now chains parent/fine
bilinear partials with angular coordinate rates and the edge weight product
rule. The height derivative explicitly includes `(fine-coarse)*weightSpeed`.
Existing GPU parent height admission retains polar, wrap, support and rounded
weight refusals. Secondary fine-detail graphs are outside this API's scope.
Grid dimensions must match the parent coordinate projection; derivative cell
budgets fail closed. Generic immutable grid APIs do not authenticate sources.

The five-file focused suite including parent-sample tests passes 26 tests.
New controls cover constant coarse/fine fields, unsupported metadata and a
nonzero changing blend between heights 20 and 40, checked at 101 analytic
ray points. No runtime call site, GPU measurement or deployment was added.

## Composition Followup

`engine/world/composed-height-reference-motion.mjs` implements the v4 height
algebra `P+(A-P)*aw+(C-P)*cw*mask` and every product-rule term. The camera
correction must subtract original P, not the actor-mixed height. It requires
bounded components and equal parameter domains, and refuses invalid reference
weights. Equal domains alone do not establish common rays or source generations;
the API explicitly returns `sourceAuthenticated:false` and is runtime-inactive.
29 focused tests pass, including nonzero rates for all three weights/mask,
zero mask, unknown component and domain mismatch. Source-owned assembly,
whole-field numerical error, first-root and normal gates remain open.

## Owned CPU Packet

`createPlanetHeightReferenceMotion` in
`engine/world/planet-height-reference-motion.mjs` copies an unshared v4 packet,
builds immutable grid snapshots, and keeps frames and moat private. Each bound
call copies the common ray once and computes parent, actor, camera and mask
components before composition. Component UNKNOWN results remain visible and
prevent composed admission. Existing independently validated packet ABI remains
a precondition; CPU ownership alone does not prove live GPU residency or bytes.

Tests in `tests/planet-height-reference-motion.test.mjs` use the retained Rocket
packet, mutate the caller packet to NaN, and require identical later results.
Shared buffers and unsupported versions are rejected. These tests establish
snapshot stability and refusal propagation, not a successful bounded full-field
cohort. GPU generation binding, numerical error, first-root and normal gates
are still open; there is no runtime activation or deployment.

## Retained Coverage Diagnostic

Run `node tools/planet-reference-motion-diagnostics.mjs`. It authenticates the
existing Rocket packet and classifier input archives, evaluates all 276 full
ray brackets, then queries each first unresolved interval after the contiguous
clear prefix. Full brackets: 2 bounded, 274 unknown. Front intervals: 275 total,
2 bounded, 273 unknown. Actor, camera and mask individually bound all 275 front
intervals; the parent alone rejects 273 with its positive-normal-Z/fixed-normal
X/Y-sign requirement. Therefore additional generic composition code is not the
next bottleneck. Investigate the parent angular domain and its numeric model,
without weakening canonical atan2/FTZ assumptions. These are CPU-only retained
coverage results, not first-root or current browser FPS acceptance. Counts and
both archive hashes are pinned in the diagnostic regression test.

Axis attribution subsequently isolates all 273 parent refusals to fixedX alone:
positive Z and fixed Y succeed. First front normalized X is approximately
[-2.8140537e-10,1.2656058e-8], Y [0.3907217,0.39073694], Z
[0.92048782,0.92052341]. This is a zero-longitude/FTZ admission issue, not a
negative-Z or polar issue. Parent UNKNOWN now exposes frozen direction bounds
and failed-axis labels; numerical bounds and admission decisions are unchanged.
The diagnostic test pins fixedX:273 and verifies the representative zero crossing.

## Real Angle Enclosure

`reference-small-angle.mjs` encloses real atan for |q|<=1/2 using 15 alternating
terms through q^29 and symmetric remainder |q|^31/31. Outward F64 arithmetic
covers every polynomial operation and remainder evaluation; no host atan result
is trusted for enclosure. Positive denominator permits atan2 reduction; latitude
uses atan(y/sqrt(1-y*y)). Unsupported ratios fail closed independently of rates.
Parent motion exposes these as separate `referenceCoordinates`.

Retained first-unresolved domains: reference parent coordinates 275 bounded,
0 unknown, while GPU-based parent/sample/composition admission remains unchanged
at 2 bounded and 273 unknown. The sampler still requires GPU coordinate bounds;
there is no source-error, first-root or runtime admission. Independent Popper
review found no concrete enclosure defect. Two new tests include 201 independent
atan controls and the recorded zero-crossing interval. The angle accuracy domain
was rechecked against [WGSL section 15.7.4.1](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy):
raw GPU atan2's listed f32 guarantee requires finite normal y, unlike this real
reference. Do not relax that GPU contract based on reference coverage.

## Reference Sampler Integration

`boundParentSampleReferenceMotion({referenceOnly:true})` now uses the separate
real coordinate rectangle. Fine wrap, coordinates and blend geometry use outward
F64 in that mode. Original immutable grid/tile/pole metadata is still validated;
polar rows, support crossings, out-of-ABI neighbors and derivative budgets fail
closed. Physical queried heights must stay finite within [-12000,12000].
The original GPU sample is returned separately, including UNKNOWN. Default false
preserves the previous GPU-gated behavior. The owned packet wrapper exposes the
explicit constructor option `referenceParentCoordinates:true`.

Retained first-front replay: opt-in reference composition 275 bounded/0 unknown,
default 2 bounded/273 unknown unchanged. The diagnostic regression asserts both.
17 focused tests pass, including zero-longitude reference-only sampling with
unchanged unknown GPU sample. No shader, runtime, query-budget or deployment
change. This does not establish the missing source-to-reference error bound.

## Full Reference Field Rate

`relief-field-reference-motion.mjs` subtracts composed height rate from packed
altitude rate, requiring equal parameter domains. The owned wrapper `boundField`
snapshots all common vectors before either calculation. Signed margins are
reported separately from boundedness; neither establishes a root or GPU error.
The altitude helper's existing sign-crossing refusal remains unchanged.

Retained 275 front domains: 273 bounded field rates, two altitude sign-crossing
refusals. Only one rate is strictly negative (lower magnitude about0.99999992);
272 bounds contain zero. A valid exact-real opaque-actor identity avoids repeated
parent interval dependency when actor weight is exactly one and mask exactly
zero, both with zero rate. It does NOT improve this cohort's sign count. All
component inputs remain validated; this is not rounded-WGSL elision. Next work
must attribute remaining derivative width rather than claiming transversality.

## Directional Subcell Improvement

The first unsigned field domain had altitude rate approximately-3.41e-6,
but actor slope rate [-.0044589,.0074842], with exact opaque weights and zero
mask. `bilinear-grid-directional-motion.mjs` now restricts each cell's fractional
coordinates to the actual footprint and evaluates both partials with the shared
cross coefficient before summing directional rates and hulling cells. Existing
grid admission and cell budgets remain authoritative. Periodic indices stay
unwrapped; corner queries retain clamped exterior extension.

Point reference sampling uses this bound instead of whole-cell independent slope
unions. Retained field results:273bounded/2altitudefallback unchanged, signed
domains improve1->202 (199positive,3negative),71stillcrosszero. Minimum reported
signed margin approximately0.0001063676. Tests pin new counts and independently
exercise subcells, four-cell signed velocity ranges, budget refusals, periodic
seams and clamped exterior. Popper actual-code review found no concrete defect.
This is CPU reference arithmetic, not GPU/root/normal/runtime/FPS admission.

## Point Reference Coordinates And Residual Attribution

Depth-three subdivision of all 71 remaining mixed-reference unsigned domains
used1057queries:3signed terminal leaves,561unknown, no entire domain resolved.
First remaining leaf spans about.01637 in ray parameter but its actor X/Y
coordinate uncertainty still spans about.222/.224texel across four cells.
The midpoint alone retains an unsigned rate. Repeating subdivision cannot
remove this GPU-coordinate-error floor; the retained diagnostic pins the result.

Point motion now separately exposes certified real-coordinate values using the
same small-angle enclosure, canonical correction and actual packed frame scales.
`boundPointSampleReferenceMotion({referenceOnly:true})` and owned model constructor
`referencePointCoordinates:true` use these for reference sampling. Defaults keep
GPU gating. The original GPU sample, including UNKNOWN, is returned separately.
Metadata, physical heights, strict support and cell budgets remain checked.
Actor mask still uses its existing conservative coordinate model; no new mask
source contract is claimed.

Pure point plus parent reference replay:273bounded field rates,2altitudefallbacks;
240positive,15negative,18stillcrosszero, versus202signed in the mixed model.
21 focused tests pass, including101independent point-rate controls and zero-angle
reference sampling with an unchanged unknown GPU sample. No shader/runtime/
deployment change; GPU source-to-reference error, roots and normals remain open.

## Unsigned Altitude Component

The old altitude API required a signed altitude derivative before returning its
interval. That is unnecessary when evaluating altitude minus terrain: an unsigned
altitude can still produce a signed final field. Both altitude helpers now accept
explicit `requireSigned:false`; default true retains historical behavior. The
packed helper still checks rounded altitude and its separate numerical error.
An interval containing zero reports altitude sign0 and lower magnitude0.
Owned `boundField` opts into unsigned component rates before testing final sign.

Current retained results supersede preceding counts: mixed-reference275bounded,
203signed(200positive/3negative),72signcross. Purepointreference275bounded,
256signed(241positive/15negative),19signcross,0unknown. The original legacy
altitudefront coverage remains272/273 (historical16/273). Mixed-residualdepth3
diagnostic now covers72domains,1072queries,3signedleaves/569unknown and no
whole-domain resolution.17focusedtests pass including default regression,
stationary opt-in, preserved value-error contract and signed terrain field from
unsigned altitude. Independent review found no concrete defect. No GPU/runtime/
root/normal acceptance or deployment.

## Remaining Reference Turns

Depth-three refinement in the CHANGED pure-reference model evaluates the19
unsigned front domains:141queries,53signed terminal leaves,27unknown leaves;
no entire domain becomes uniformly signed.12domains have independently bounded
positive AND negative subintervals. These witnesses disprove global reference
monotonicity for those domains; they do not establish field zero crossings.
The first unresolved example straddles actor texel X143 across two cells,
although its midpoint has a strictly negative field derivative. This is
consistent with piecewise bilinear slope changes, not the former.22texel GPU
uncertainty floor. First opposite witnesses: positive derivative approximately
[.00126033,.00126128] on[136.25225,136.26863], negative derivative approximately
[-.00043384,-.00042466] on[136.28501,136.31776].

The diagnostic retains complete bounded refinement and conservative unresolved
leaves, and the regression test pins counts, sign witnesses and the cell crossing.
Next is ordered first-root bracketing/source error, not forcing a global sign or
repeating this depth-three experiment unchanged. These are retained CPU reference
rays, not current primary-render/image/GPU/FPS acceptance.

Independent review found two reporting gaps, now corrected:141 counts traversal
queries, with one additional midpoint diagnostic evaluation recorded separately.
The first opposite-sign witnesses now retain their full input ray/context for
replay, in addition to both signed subintervals. No false-clear classification
was identified; unresolved status continues to dominate incomplete coverage.

## Reference Values And Endpoint Bracket

The directional subcell helper now also encloses reference bilinear values as
`a+(b-a)*u+(c-a)*v+(d-c-b+a)*u*v`, hulling all covered cells with outward F64
arithmetic. Point reference sampling consumes this value instead of the much
wider raw corner union. Physical raw grid validation remains separate.
Altitude exposes `norm4-R`, the exact-real identity of the canonical rational
height expression; field values subtract the composed reference height.

Retained275front values:273strictpositive,1strictnegative,1zeroIncluded,0unknown.
Only `crossing-control` has opposite certified endpoint signs, with two extra
endpoint evaluations: left[.07730435,.07927182], right[-.15121128,-.14924380].
This is a reference bracket, not proof of the earliest source/GPU intersection;
the old canonical positive prefix has a distinct numerical-error contract.
22focusedtests pass, including independent subcell value controls and altitude
norm identity checks. Source-to-reference error, prefix equivalence, normal and
actual runtime/FPS acceptance remain open. No runtime/deployment change.

## Ordered Full-Ray Reference Replay

The existing left-first classifier now also runs all276original ray domains
against owned reference field values, with unchanged maxQueries128/minSpan.25
and stop-at-first-unresolved policy. Initial mask-coordinate gating left273
unsupported-angle refusals. Explicit `referenceOnly` mask evaluation now uses
the same certified real coordinates as actor/camera while still validating
dimensions/moat via the original GPU model and retaining its UNKNOWN separately.
The owner forwards this only with explicit referencePointCoordinates; defaults
are unchanged.

After that integration:1clear,1negativewitness,274unknown,17087traversalqueries.
All274unknowns stop at zero/contact intervals rather than unsupported coordinates.
All276partitions cover their domains, including explicit UNKNOWN/unvisited suffixes;
this is NOT fully evaluated coverage or first-root certification. A negative
witness likewise does not identify earliest contact. No whole-ray/performance
improvement is claimed. Seven focused tests pass and independent review found
no admission gap. Next is value-width/contact attribution and source error,
not more derivative-sign tightening. No runtime/GPU/deployment change.

## Near-Opaque Mix Dependency

First false reference contact occurred on ray1536 near t5234: altitude about346.376,
actor height about342.459 and actor weight[.999999999593,1], but the expression
P+(A-P)*aw widened composed height to[326.193,358.726] because P was repeated.
Even an endpoint evaluation inherited that artificial32m spread.

For reference aw>=.5, composition now evaluates the exact-real identity
A+(P-A)*(1-aw), with outward complementary weight intersected with its known
real[0,1] range and derivative -awSpeed. Exact zero mask and zero mask rate omit
the camera term only AFTER all components are validated. Neither operation
changes or certifies rounded WGSL. A synthetic100m parent range plus.001m actor
range near weight1 now stays below.001001m and encloses all independent corners.

Fullordered result remains1clear/1negativewitness/274unknown; queries18147.
The old false contact is gone:273rays now stop at `camera: Raw point support
crossing`. First stop moves to t5764.36..5764.49; all three diagnostic point
values are positive. The remaining control stops at zero/contact. Four extra
diagnostic queries are separately counted; full input context is retained.
No whole-ray/root/FPS success is claimed. Next is continuous WEIGHTED point
support handling or exact source-owned real zero-mask policy, not relaxed raw
height support checks. GPU source error and runtime acceptance remain open.

## Owned Zero-Mask Identity And Parent Subcells

The owned CPU model adds explicit/defaultfalse `zeroMaskCameraElision`. Only an
exact reference mask0 AND rate0 substitutes zero correction input for algebraic
composition. Original camera results, including UNKNOWN at raw support crossing,
remain in `components.camera`; `referenceCameraPolicy` distinguishes elision.
This relies on one finite owned packet and exact-real algebra, not GPU evaluation
or generic callback authentication. The generic composer still requires bounded
inputs. Captured camera-crossing regression requires plain mode UNKNOWN and
elided mode strictly positive, with original refusal retained.

Mixed base VALUE is now hulled over eight independent P/A/weight corners; its
derivative chain remains separate. This prevents repeat-parent widening near
the.5 representation switch. Parent/fine sampling also consumes the existing
directional subcell helper's values/rates instead of entire corner unions.

Latest ordered276replay:1clear/1negativewitness/274unknown,20148queries. All273
ordinary rays now reach actor raw support crossing, first near t6707.58..6707.71;
three point values are strictlypositive around5.1096. The remaining control
stops at zero/contact. These supersede camera5764/18147query diagnostics, but
are NOT full-ray/performance/root acceptance. Next is continuous WEIGHTED actor
support, preserving raw-height discontinuity and source-error distinctions.

## Continuous Weighted Support

`weighted-point-correction-reference.mjs` bounds the real correction `(H-P)*W`
and rate `(H'-P')*W+(H-P)*W'`. It clips the reference coordinate footprint to
inside support, uses actual-subcell bilinear values/rates and smooth-edge weights,
then unions exact zero for any outside portion. This is valid piecewise/a.e. for
the continuous weighted correction; it NEVER gives a finite derivative to raw
height's jump. Parent parameter domain, immutable grid metadata, physical values
and cell budget are validated; original GPU sample/UNKNOWN remains separate.

Owned constructor option `weightedSupportReference:true` is defaultfalse and
requires explicit real parent/point coordinates. On a raw-sample refusal only,
the owner composes parent +actorCorrection +cameraCorrection*mask, including both
product-rule terms. Exact-zero camera-mask policy remains explicit. Original
raw component results stay visible; bounded weighted corrections are separate.

Retained fullordered276rays:274clear,1negativewitness,1zero/contact;32531queries,
maximum128perray unchanged. All273original source rays have positive covers;
the clear control passes, negative control remains blocked, crossing-control
stops with opposite endpoint signs. Four extra contact diagnostic evaluations
are counted separately. This supersedes the previous actor-support refusal.

Seven focused tests initially passed: independent plane/smoothstep controls over
edges/corners, outside zero, GPU UNKNOWN separation, bad metadata/parent domains/
budgets, and captured actor-crossing integration. The specialist implemented the
isolated helper/tests; coordinator reviewed math and integrated the owner. No
shader/GPU/runtime change or deployment. The canonical source-to-reference error
gap, earliest root, normals and actual performance remain unproven.

Final integration suite:8testsPASS. Specialist integration review found no
mathematical admission defect and identified a synthetic camera-record metadata
gap; it is now frozen with parameter domain, separate GPU status and false flags,
matching the correction helper's immutable result contract.
