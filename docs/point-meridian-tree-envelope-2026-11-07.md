# Rounded Point Longitude Tree Envelope

## Method

`tools/point-meridian-tree-envelope.mjs` extends the previous F64 hypothesis with
an outward enclosure of the stated longitude operation tree over a supplied
finite T interval. It reuses existing directed F32/FTZ operations and the
verified atan series/4096-ULP envelope, rather than a fitted epsilon, sampled
coordinates, a gamma-times-result estimate or host transcendental accuracy.

The sequence is literal position, anchor subtraction, three dot products,
`h=c*z-s*y`, atan2 and grid multiply/add. Dot ordering and contracted position
arithmetic are enclosed by the existing primitive hulls. Cross-expression
reassociation is NOT established by those hulls. Input validation was separated
from the old scalar model so enclosure code never calls `Math.atan2` indirectly.

`coverPointMeridianTree` subdivides unresolved intervals within a fixed budget:
default 64 leaves/depth12; maximum 256/depth16. Every leaf encloses its entire
closed interval; shared endpoints and ordered leaves cover the complete supplied
range without gaps. At most `2*maxLeaves-1` envelope evaluations are performed.
Any unsupported or support-overlapping leaf prevents success. This is interval
coverage, not endpoint sampling, and it never grants a whole-terrain miss.

## Retained Results

Inputs are the exact frame and verified GPU argument packets routed by
`docs/point-meridian-qualification-2026-11-07.md`.

| Root | Supplied Interval | Leaves / Evaluations | Unresolved Leaves | Conditional Result |
| --- | --- | ---: | ---: | --- |
| 236,256 | [.01,1720.4532470703125] | 64 /127 | 64 | No exclusion |
| 559,453 | [.01,1320.3372802734375] | 2 /3 | 0 | West exclusion under stated tree |
| 236,256 | [.01,f32(1e12)] | 64 /127 | 28 | Unresolved |
| 559,453 | [.01,f32(1e12)] | 64 /127 | 27 | Unresolved |

The second accepted-prefix cover's coordinate hull is
[-0.2828369438648224,-0.02160644344985485]. A single box over that prefix gave
[-0.3134765923023224,0.008941651321947575] and could not exclude support. Splitting
recovers interval tightness without dropping the atan2 allowance or rounding.

The short intervals end at the LAST OBSERVED accepted state. They do not cover
the unobserved remainder of the actual root. The raw argument `maxT=f32(1e12)`
is the INCOMING caller limit, not the shell-clipped root exit: canonical
`intersectGlobalReliefDistance` computes `min(maxT,shell.y)`. Do not confuse that
very wide diagnostic interval with the actual terrain shell interval.

## Next Gate And Limits

Obtain the authoritative shell-clipped interval using the same source/frame
before qualifying a whole-root shortcut; a guessed end distance is not enough.
Keep arbitrary permitted reassociation and numerical boundary cases as separate
proof obligations. Excluding the point window never excludes regional/parent
height data. Keep the original field, root budget, support cap and fallback.

No production shader, resource, quality setting, hardware job or compiler run
changed. Every result retains `portableWgslCertificate:false`,
`arbitraryReassociationSupported:false`, `canRejectRay:false` and
`performanceAccepted:false`. These CPU bounds are not GPU observations,
performance measurements or evidence that the Earth FPS problem is solved.

## Verification

37 focused CPU tests passed, no failures/skips, covering this tool, previous
qualification, primitive/atan/error-budget oracles and the raw argument evidence.
Tests cover partition continuity, budget exhaustion, unsupported horizons/axes,
entering support, immutable outputs and host-atan independence. Independent
review found no cover/literal-tree correctness issue. No new browser/native
image, full application build, GPU execution or deployment is implied.
The combined cache/bank/current-source/evidence and arithmetic run also passed
106 checks with no failures/skips.

```text
node --test --test-concurrency=2 tests/point-meridian-tree-envelope.test.mjs tests/point-meridian-qualification.test.mjs tests/relief-f32-ops.test.mjs tests/relief-atan2-envelope.test.mjs tests/relief-rounding-budget.test.mjs tests/solar-root-arguments-evidence.test.mjs
```

Normative reference: [WGSL 2026-11-06 floating-point evaluation](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-evaluation).
The full original goal remains active and incomplete.
