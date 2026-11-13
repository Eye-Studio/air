# Identical-ticket adaptive bound attribution

CPU contrast: disabling affineVertical on shell-enclosed273rays changes source
clear273->0 and classifier queries5905->34972. This does NOT identify a missing
GPU feature: archived radial.wgsl already calls airIvAffineVertical. Earlier
component-only GPU hypothesis is corrected. No duplicate implementation needed.

Compared CPU/GPU outputs on all8736identical recorded tickets with actual frame,
rays and finite point/parent/tight-weight policies. GPU/CPU counts:
819unknown/unknown,273unknown/straddling,1608straddling/straddling,
3137straddling/positive,2626positive/positive,273unknown/positive.
Models need not yield identical bounds to remain conservative.

Across7371mutually bounded records, median GPU/CPU width: altitude1.017886,
parent7.844704, field1.560241. Actor/camera heights1.053803/1.003746.
Parent-grid bounds are a concrete next target. Ratios do NOT establish a GPU
frame-time cause or authorize narrowing without valid source enclosure.

evidence/tight-adaptive-attribution-20261114/cpu.zip retains both CPU policy
controls, attribution and tool. Replay re-evaluates every ticket. No new GPU
execution/default/deploy. Next parent cover-versus-exact hierarchy footprints;
preserve failed adaptive evidence and UNKNOWN fallbacks, not duplicate affine.
