# Fine Parent Trace Domain Candidate

## Version3 Current-Payload Authorization

VERSION2 GPU317ray gate PASSED:24/24misses recovered,0lost/163oldhits,
queries9121->6142, maxretainedt delta18m, maxactualcanonicalrootfield14.885m,
errors0. This is not image/FPS/native/default admission.

Independent review identified a real integration risk: production buffers have
extra capacity. A shorter later v1 upload can leave a valid old trailer in that
capacity. VERSION3 keeps the16word shape/geometry but explicitly sets v1
HEADER15 to the CURRENT trailer offset (old legacy header15 remains0). The
shader requires header15==computed fine-array end before reading the trailer.
All other existing words and ALL heights are bit-identical. Source producer
must validate/write the complete extended payload; ordinary legacy uploads
authorize no trailer regardless of leftover allocation bytes. Test cleanlegacy
versus oversizedlegacy-with-stale-valid-trailer on the SAME enabled GPU pipeline.
This supersedes the earlier all-header-prefix-identical candidate invariant;
the default producer and disabled WGSL remain unchanged. Point/dual integration
and normal RHI validation remain explicit separate gates, not inferred support.

## Version2 Domain Refinement

Initial sphere-only VERSION1/12word GPU trial317rays recovered21/24 oldfalse
misses, lost0of163oldhits, queries9121->6338, retained-hit delta<=18m and
actual canonical root residual<=14.885m. Full24recovery gate FAILED, not accepted.
No guard reduction or budget change follows. VERSION2 uses16words and also
encloses the angular support by longitude halfspaces and latitude cones.
Slots8/9 are west inward unit normalXZ;10/11 east inward unit normalXZ;
12southSine rounded downward,13northSine rounded upward;14/15 reservedzero.
The original sphere and its padding remain unchanged.

Any child-support point q satisfies dot(nWest,q)>=0 anddot(nEast,q)>=0.
Therefore max(0,-dot(nWest,p),-dot(nEast,p)) is a lower distance to support,
apart from guarded coefficient/position arithmetic. For normalized directiond,
latitude lower distance is0.5*r*max(0,sinSouth-d.y,d.y-sinNorth). Proof:
direction-component gap<=2*sin(alpha/2); for alpha<=pi/2, halfgap<=sin(alpha),
and for largeralpha halfgap<=1. Min distance to a positive radial ray is
r*sin(alpha) whenforward, otherwise r. Take MAX of these independent lower
distances and the sphere lower distance, then subtract the SAME engineering
distance guard. This shrinks neither valid geometry nor the safety margin.
CPU independent support/lower-distance tests and new GPU gate are required.
The older12word schema description below is historical and not currentv2.

Material delta from published73860c6d: classify the v1 fine child by a bounded
root-support sphere and retain its global parent's Lipschitz bound separately.
This is not another header-scalar replacement, cell min/max tree, loop-budget
increase, Solar split or false-mask matching. The fine height/sampling source
and existing default WGSL/packets must stay unchanged when the option is absent.

## Candidate Data Contract

`engine/terrain/fine-parent-trace-contract.mjs` fixes an optional12F32 trailer
immediately AFTER the single-v1 fine height array. Existing header/height words
are preserved. Slots: tag8388607, version1, parentL, supportRadius, centerXYZ,
minimumRadius; four reserved zeros. Default production has NO trailer and no
new shader transform. Unsupported/unowned/malformed input must fail closed.

CPU producer `appendFineParentTraceBounds(packet, parent, {radius})` takes the
actual canonical single-v1 fine packet and actual unmodified owned-global
parent packet from the same producer. It returns a new Float32Array. It does
not mutate either source or alter sampling/collision. Source ownership must
be enforced by its eventual field-producer caller; arrays alone are not proof
of ownership. This candidate initially supports single-v1 fine only, not dual
fine or point ABI acceptance. No ordinary RHI registration is implied.

Center is body-relative R*up at latitude85-y*5 and longitudex*5-175 degrees.
Every fine-support direction is within angular path10degrees of that center.
Surface-root distance from center <= R*(10*pi/180)+max(abs(all parent/fine
height extrema)). Add center F32 quantization error and outward engineering
guard before upward F32 radius rounding. Parent tangent slope is rescaled to
the conservative lower F32 radial domain already used by the fine producer,
retains the1.0002 guard and rounds its final positive L upward. New parentL
must not exceed existing fineL; otherwise reject, never clamp a needed bound.

## Shader Contract

Optional source transform is OFF by default and leaves source byte-identical.
Outside the guarded root-support sphere and above the stored lower domain,
trace the COARSE parent field with parentL and cap the step at sphere entry.
Inside/near sphere, malformed trailer, unsupported source or invalid arithmetic
retains the canonical child field/bound. Never lower a bound while continuing
to evaluate the child outside an unproved domain. Normals and public field
sampling remain canonical. A nonzero point field cannot be bypassed merely
because it is outside the fine child's sphere; point/dual integration requires
its own explicit contract and gates.

The sphere/distance padding is an engineering guard, not a universal F32 proof.
Require independent containment/lower-distance tests over seams, poles, radius
rounding and large scales; actual new24ray recovery plus old-success retention,
near-ball/fine-support transitions, image/normal/fullframe/native gates before
any default/public admission. Stable public73860c6d remains unchanged.
