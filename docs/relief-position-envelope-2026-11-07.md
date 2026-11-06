# Position Expression Rounding Envelope

## Scope And Construction

This separates the position arithmetic part of the error gate in
docs/relief-segment-observer-2026-11-07.md. It does not yet bound coordinate
projection, terrain interpolation or complete field evaluation.

tools/relief-position-envelope.mjs exports boundReliefPositionF32(ray). Its
admitted inputs are finite F32 origin/direction components with absolute value
at most1e9, nonzero direction and a finite ordered T interval in[0,1e9]. T
endpoints may be F64; the parameter hull includes outward F32 conversions.
Output coordinates can exceed the world-support mapper's1e9position domain:
callers must check the next layer's own domain separately.

The helper reuses composed-height-interval.mjs rather than duplicate its
directed F32 conversion and adjacent-F64 operations. Each component includes:

- Optional zero when an F32 input or intermediate is subnormal.
- The real product interval, with adjacent-double enclosure of host arithmetic.
- Separate directed-F32 multiply then directed-F32 add, with optional flushing.
- A contracted multiply-add path without product quantization.
- The union of both paths, with unconstrained zero sign and immutable copies.

This follows the dated [WGSL rounding/flush contract](https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy):
rounding direction is not fixed, and qualifying subnormal inputs/outputs may
be replaced with zero. No nearest-only or half-ULP assumption is used. F64
padding also matters: an F32 product plus another F32 value need not have an
exact F64 sum when exponents differ greatly. Observed hardware errors are NOT
inputs to this construction.

The precise model is only ro+rd*t evaluated as separate multiply/add or one
contracted operation. It does not prove arbitrary algebraic reassociation or
cross-expression/inlining behavior in an entire shader. It grants
singleExpressionEnvelopeDerived=true under stated assumptions, while
canRejectRay/portableWgslCertificate/fieldCertificate/performanceAccepted stay
false. No production code, shader, compiler mode or setting changes.

## Verification

Unit tests use an independent BigInt dyadic oracle for directed F32 rounding,
including cancellation, exponent gaps, ties, non-ties, subnormals/flush choices,
nonunit directions, F64 parameter intervals and negative zero. Additional dense
selected cases exercise both separate and contracted paths. These are finite
tests of the implementation, not a formal proof over every shader execution.

tools/probe-relief-position-envelope.mjs then decodes the SAME pinned input and
normal output from the preceding actual GPU observer. It performs CPU-only
replay, without launching a GPU or changing stored observations:

| Observation | Result |
| --- | ---: |
| Actual retained GPU positions | 5334 |
| Scalar coordinates checked | 16002 |
| Observed scalar coordinates outside expression boxes | 0 |
| Largest point-box component width | 0.03125m |
| Largest actual position error from F64 ro+rd*t | 0.011415138840675354m |
| Complete leaf intervals with expression boxes | 1136 |

The whole-leaf boxes include all12cohort rays, even unresolved budget leaves;
they do NOT label those leaves clear. A broad position box is not a radial or
field bound. Do not discard ray-position correlation when calculating radial
altitude; the prior correlated ray support exists for that reason.

The retained replay checks pin both implementation modules after LF
normalization. They also verify tuple decoding, raw coordinates, closed boxes,
source-derived replay and semantic mutants. Replaying the same helper is
consistency evidence; independent arithmetic tests are kept separate.

## Continuation

Next bound the remaining rounded coordinate/frame/field operations and their
built-in domains, then query source support with that uncertainty. Do not attach
these position boxes to the old F64 field-clear flags unchanged. A uniform
height epsilon derived from one adapter's observed maximum is not sufficient.
Only after composed support and field clearance are admitted should the shared,
amortized GPU hierarchy and ALL-pass cost gate follow. No CPU per-ray replay is
registered in the game, and this is not an FPS improvement or deployment.

Reproduce with node tools/probe-relief-position-envelope.mjs FRESH_OUTPUT.json
and node --test tests/relief-position-envelope.test.mjs
tests/relief-position-envelope-readback.test.mjs. The CLI refuses an existing
output and pins retained source inputs; it needs neither the large original
capture nor a new GPU process.

docs/evidence/relief-position-envelope-20261107/report.json.gz retains all point
and segment boxes. Raw2522045B/SHA
22e972d95deae29029c09dc852622bee9c9e48d8159cf8d3ed227d7b2d4c20fa.
GPU inputs/readback are referenced, not duplicated. One Codex specialist authored
the expression model, exact-dyadic tests and retained replay checks; coordinator
reviewed the construction and ran the actual replay. No paid Cursor retry or
browser/security/driver/counter/clock changes. Full original goal remains ACTIVE.
16focused/449expanded CPU tests pass,0fail/0skip; tests.log.gz retains the final
run. Ordinary pass assembly succeeds, not an application build or new GPU/image/
FPS gate. Both bounded CPU replay invocations exited0 and left no running job.
