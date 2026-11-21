# Glass Floor Film Contact Eligibility Boundary

Pure evidence/adapter for floor-film **input eligibility** against the existing
contact solver path. Not proximity inference, forced probe `p2`, wetting, GPU
readback, puddle retention or gameplay activation.

## Verdict

**Opt-in committed GPU floor-contact evidence is implemented.** Canonical raw
`shaders/compute/liquid-motion.wgsl` preserves the prior motion pipeline ABI
(bindings **0..7** only) so `native/src/bin/liquid-motion-probe.rs` can
concatenate contact+motion raw without storage binding 8. Default
`createLiquidFluidGpu` uses that raw (strip is a no-op on clean markers).
Opt-in `createLiquidFluidGpu(..., { floorContactEvidence: true })` calls
`assembleFloorContactEvidence(motion)` to inject binding 8 + write sites at
`/*FLOOR_CONTACT_EVIDENCE_**/` markers (still ≤8 storage buffers). No duplicated
contact/motion solver logic; motion behavior unchanged when evidence is off.
Module: `engine/water/floor-film-contact-evidence.mjs`. Focused Node:
`tests/water-floor-film-contact-evidence.test.mjs`.

## Portable ABI scope (QA 99d1d77f1)

| Consumer | Motion WGSL | Storage bindings |
| --- | --- | --- |
| Canonical raw / native probe concat | file as checked in | 0..7 |
| Default fluid owner | `stripFloorContactEvidence(motion)` | 0..7 |
| Opt-in evidence owner | `assembleFloorContactEvidence(motion)` | 0..8 |

`GlassContactResult.floorContact` remains a **result field** in
`liquid-glass-contact.wgsl` (not a storage binding). Raw motion ignores it;
assembled motion may OR it into `floorContactBits`.

## Trace: `resolveLiquidWorldContact` → commit

1. `shaders/compute/liquid-glass-contact.wgsl::resolveLiquidWorldContact`
   clears a per-invocation latch, validates floor packet (`floor.y` exact
   `0`/`1`, finite height), runs `glassResolveRemainingTime` with floor
   enabled, then `liquidWorldProjectFinalVelocity`.
2. Floor events call `glassApplyFloorContact` (support clamp + inward-speed
   remove). A **successful** apply sets `glassFloorContactApplied`. Final
   manifold uses `abs(floorClearance) <= tolerance*8` for **velocity
   projection only** — clearance does **not** set the contact bit.
3. Return type is
   `GlassContactResult { position, velocity, ok, work, floorContact }`.
   `floorContact` is published only when the full resolve returns `ok` and
   the latch was set by `glassApplyFloorContact`.
4. Assembled `liquid-motion.wgsl::predictLiquid` ORs `result.floorContact`
   into `floorContactBits[i]`. `commitMotion` clears bits on motion
   fail/rollback and still republishes prior poses. `motionStatus` remains
   **16 bytes / 4×u32**: fail, work sum, unresolved, reserved
   (`FLOOR_FILM_CONTACT_STATUS_*`).

CPU oracle `rotating-contact-response.mjs` can push `contacts[].kind==='floor'`
on apply, but that is a **per-call return**, not a committed GPU packet field.
Do not treat oracle proximity/manifold gates as film eligibility.

## Committed packet (opt-in)

Pairing with the transfer ledger (`commitFloorFilmTransfer` /
`eligibleTransfers`) needs same `revision` / `sceneId` / `pose` / `step` /
`count` plus `particleFloorContactBits` (length `count`, set only after
trusted floor apply) and aggregate `status` with fail/unresolved zero before
accept. See `FLOOR_FILM_CONTACT_REQUIRED_PACKET`.

**Same-step generation eligibility** = `particleFloorContactBits[i] != 0` **and**
full motion/density transaction aggregate `status[FAIL]==0` and
`status[UNRESOLVED]==0` after the step. Rejected/rolled-back transactions are
not eligible even if a mid-step apply latched. Contact success does not imply
retained film volume. Marker: `FLOOR_FILM_CONTACT_EMIT`.

Default owner exposes `floorContactBits === null`. No host readback in
gameplay; bits stay GPU-resident.

## Wetting policy

Wetting stays an **explicit separate** input. Contact success does not imply
retained film volume. `wettingEligible` pretenses are rejected as
`wetting-eligibility-forbidden`.

## Checks And Open Gates

```text
node --test tests/water-floor-film-contact-evidence.test.mjs
```

Node boundary + optional Naga via retained D/`AIR_WGSL_VALIDATOR` only.
No browser/GPU/install/deploy; native probe binary not rebuilt here. Open:
trusted producer handoff into the film ledger adapter
(`floor-film-contact-evidence.mjs` still fail-closes forged host packets);
contact still ≠ retained film; no gameplay readback; live Vulkan probe /
ordinary gameplay GPU acceptance remain coordinator gates.
