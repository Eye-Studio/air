# Glass Floor Film Contact Eligibility Boundary

Pure evidence/adapter for floor-film **input eligibility** against the existing
contact solver path. Not proximity inference, forced probe `p2`, wetting, GPU
readback, puddle retention or gameplay activation.

## Verdict

**Committed GPU motion does not expose trusted per-particle floor-contact
generation.** Floor film must not invent `eligibleTransfers` from clearance or
labels. Module: `engine/water/floor-film-contact-evidence.mjs`. Focused Node:
`tests/water-floor-film-contact-evidence.test.mjs`.

## Trace: `resolveLiquidWorldContact` → commit

1. `shaders/compute/liquid-glass-contact.wgsl::resolveLiquidWorldContact`
   validates floor packet (`floor.y` exact `0`/`1`, finite height), runs
   `glassResolveRemainingTime` with floor enabled, then
   `liquidWorldProjectFinalVelocity`.
2. Floor events call `glassApplyFloorContact` (support clamp + inward-speed
   remove). Final manifold uses `abs(floorClearance) <= tolerance*8` for
   **velocity projection only**.
3. Return type is `GlassContactResult { position, velocity, ok, work }` — no
   floor-contact bit, kind, or particle index lane.
4. `shaders/compute/liquid-motion.wgsl::predictLiquid` stores candidates;
   `commitMotion` publishes positions/velocities when `motionStatus[0]==0`, else
   republishes prior (atomic rollback). `motionStatus` is **16 bytes /
   4×u32**: fail, work sum, unresolved count, reserved
   (`FLOOR_FILM_CONTACT_STATUS_*`).

CPU oracle `rotating-contact-response.mjs` can push `contacts[].kind==='floor'`
on apply, but that is a **per-call return**, not a committed GPU packet field.
Do not treat oracle proximity/manifold gates as film eligibility.

## Required committed packet (absent)

Future pairing with the transfer ledger
(`commitFloorFilmTransfer` / `eligibleTransfers`) needs same
`revision` / `sceneId` / `pose` / `step` / `count` plus
`particleFloorContactBits` (length `count`, set only after trusted floor apply)
and aggregate `status` with fail/unresolved zero before accept. See
`FLOOR_FILM_CONTACT_REQUIRED_PACKET`. Rollback remains whole-population prior
poses when status fail/unresolved is set.

Exact emit point for a future bit: after successful `glassApplyFloorContact`
inside `glassResolveRemainingTime` (and optionally final-manifold floor-active),
written before/with `commitMotion` under the same fail gate. Marker constant:
`FLOOR_FILM_CONTACT_EMIT`.

## Wetting policy

Wetting stays an **explicit separate** input. Contact success does not imply
retained film volume. `wettingEligible` pretenses are rejected as
`wetting-eligibility-forbidden`.

## Checks And Open Gates

```text
node --test tests/water-floor-film-contact-evidence.test.mjs
```

Node boundary only. No browser/GPU/install/deploy. Open: GPU per-particle floor
contact emit + trusted producer into film transfer; contact still ≠ retained film.
