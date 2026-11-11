# Affine Relief Segment Bounds

## Actual Bottleneck And Change

Captured planet/Sun visibility includes174572queries x1024steps. Prior CPU
interval classification cannot complete any of273retained clipped rays at128
queries. This is not a reason to lower the runtime cap, discard terrain or infer
that the capped original miss means the ray is truly clear.

`engine/world/affine-ray-vertical-envelope.mjs` preserves the common ray time in
`dot((origin+direction*t)-camera,up)` rather than independently boxing each
coordinate. The midpoint-up real expression is affine; extrema occur at time
endpoints. Endpoints are outward F32 intervals. Error terms cover component
construction/FTZ (16events), uncertain normalized-up, and dot reassociation/FTZ
(32events), plus explicit host-double calculation slack. Up normalization still
uses the existing operation-model bound; no whole-compiler proof is implied.

For ideal component magnitudeD, construction errorE, midpoint-upm and radiusrho,
the propagated reserve includes `|m|*E + rho*(D+E)`. Omittingrho*E is unsafe;
Popper supplied the concrete ro=cam=1e8,rd=1,t=5,up[-1,1] counterexample:
F32 displacement8 differs from ideal5. This term and that regression test are
retained. Direction FTZ is explicitly amplified by time; up FTZ by unweighted
displacement scale. They do not depend on unrelated host-error slack.

`boundRadialAltitude` optionaffineVertical defaultsfalse and retains all later
tangent/rational-altitude operations. `buildComposedReliefEnvelope` snapshots
that policy explicitly asaltitudePolicy; caller query arguments cannot override
it. Unsupported domains still returnunknown, never a visibility miss.

The composed builder also admits the previously reviewed signed-weight
polynomial viaheightPolynomial=false bydefault. This is the same captured
mix(P,A,a)+(C-P)*w*m graph, with actual unclipped weight intervals restricted to
[-.25,1.25],64-event arithmetic and unweighted FTZ reserves. Unknown coordinate,
support and out-of-contract cases are still rejected. No weights are clamped.
compositionPolicy identifies this option. All policies reuse one immutable
pyramid/frame snapshot; no extra world-data arrays or runtime registration.

## Reproducible Evidence

35focused tests PASS across affine/radial/composed/polynomial/classifier models.
New tests compare against EXISTING authenticated actual RTX captures, not a new
GPU execution or newly qualified runtime shader:

- Radial archive9bc4b206:12305sample heights enclosed,2457real interval bounds
  narrower. All2462default context bounds remain exactly the historical results.
- Composed archivecd6938b8:9575actual field values enclosed,577newly supported
  contexts relative to the default model. Active actor/camera blends retained.
- Original model/source archives keep immutable source pins; neither capture is
  repinned as having run the new code. Current default outcomes are replayed.
- Deterministic CPU controls cover400F32rays, five time samples, fused/nonfused
  position construction, six dot orders, tangent cancellation, FTZ, uncertain-up
  cross terms and invalid input domains. These are operation-model checks only.

With opaqueActorElision+affineVertical+heightPolynomial enabled, all273rays still
returnUNKNOWN at unchanged128queries (34944total). Unknown leaves now include
283actor atan2-zero-domain failures,9378camera support-boundary failures and
3401budget-exhausted leaves. These are leaf counts, not distinct rays. Interval
coverage remains gap-free and no exhaustion is converted to a miss/root.

Next concrete domain gap is the camera point-grid support crossing: canonical
sampling returns zero outside support and a bilinear sample inside, while the
current model deliberately rejects a segment straddling that boundary. Any
extension must jointly enclose height/weight values and retain mask/parent
correlations conservatively. Near-zero atan2 support also remains unresolved.
Increasing the query budget unchanged is not the next action.

No rendering default, WGSL source, quality/detail setting, cap, production
deployment or GPU/browser process changed. Reported planet FPS is STILL OPEN.
Independent Popper review found no under-enclosure in the declared model;
identified sparse-array admission and misleading default policy naming were
corrected. Sparse up/ray arrays now explicitly reject with RangeError. The
default composition is named linear-height-f32-64ops-v1, not claimed convex.
