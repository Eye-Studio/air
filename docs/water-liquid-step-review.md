# Rejected Liquid Substep Candidate

2026-10-02: Cursor job water-liquid-step-20261002-v1-4278bdb2 completed in
230.203s, exit0, exactly two allowed new files, no violations. Worker reported
nine passing tests. That original candidate was NOT integrated unchanged.
Coordinator subsequently integrated a repaired translational CPU prototype;
see docs/water-particle-foundation.md. Rotation/GPU/scene remain incomplete.

## Confirmed Defects

Coordinator executed the candidate API with one particle at `(0,.005,0)`,
radius .001, default glass bottom .004, h .01, mass .000001, rest density1000,
dt .01, gravity zero, densityIterations0.

1. With velocity `(.1,.1,0)`, the returned position stays `(0,.005,0)` and all
   velocities become zero although the particle should move away from the
   floor. Initial CCD contact at fraction0 is treated as a blocking impact
   regardless of separation direction; tangential motion is also discarded.
2. Raising the vessel at .01m/s over the step with a stationary particle returns
   `penetration unresolved`, clearance -.0001. The response holds a time-of-impact
   position rather than advancing contact through the remaining moving-boundary
   interval. Subdivision alone does not solve exact initial resting contact.
3. The worker's high-speed moving-wall test accepts the old particle position
   after the whole vessel has passed it. Checking only endpoint penetration
   misses the resulting wrong-side crossing. A later imposed velocity does not
   restore the lost contact path or confinement.

## Required Correction

Resolve continuous contact trajectories over the remainder of the interval,
including separation/sliding and moving contact frames, not a stop-at-first-hit
clamp. Re-sweep corrected trajectories, enforce bounded contact work, and return
atomic failure when the continuation cannot be resolved. Density corrections
need the same release/sliding semantics against the current pose. Test actual
particle paths and final side/confinement, not merely no endpoint penetration
and inherited velocity. Final density diagnostics remain post-constraint.

No extra paid retry was launched. Coordinator repaired these reproductions
using translating-frame remaining-time response, geometric clearance
certificates and multi-contact velocity constraints. These original findings
remain a record of why the worker's nine tests were insufficient.
