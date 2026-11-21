# Glass Floor Film Contact Eligibility Boundary

Pure evidence/adapter for floor-film **input eligibility** against the existing
contact solver path. Not proximity inference, forced probe `p2`, wetting, GPU
readback, puddle retention or gameplay activation.

## Verdict

**Opt-in committed GPU floor-contact evidence is implemented**, and the QA
**committed → transfer handoff** now requires explicit retention policy plus
same-step committed state. Canonical raw `shaders/compute/liquid-motion.wgsl`
preserves the prior motion pipeline ABI (bindings **0..7** only) so
`native/src/bin/liquid-motion-probe.rs` can concatenate contact+motion raw
without storage binding 8. Default `createLiquidFluidGpu` uses that raw (strip
is a no-op on clean markers). Opt-in
`createLiquidFluidGpu(..., { floorContactEvidence: true })` calls
`assembleFloorContactEvidence(motion)` to inject binding 8 + write sites at
`/*FLOOR_CONTACT_EVIDENCE_**/` markers (still ≤8 storage buffers). No duplicated
contact/motion solver logic; motion behavior unchanged when evidence is off.
Module: `engine/water/floor-film-contact-evidence.mjs`. Focused Node:
`tests/water-floor-film-contact-evidence.test.mjs`.

**Particle slot → volume/sample ownership is not available** on the real fluid
owner. Opt-in exposes a CPU `particleSlotLifecycle` descriptor;
`resolveFloorFilmSlotVolumeOwnership` reports the producer seam and refuses
synthetic samples. No extra GPU ownership buffer; default ABI/gameplay unchanged.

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

## Committed packet + retention handoff

Pairing with the transfer ledger (`handoffCommittedFloorFilmTransfer` →
`commitFloorFilmTransfer`) needs same `revision` / `sceneId` / `pose` / `step` /
`count` plus `particleFloorContactBits` (length `count`, set only after
trusted floor apply) and aggregate `status` with fail/unresolved zero before
accept. See `FLOOR_FILM_CONTACT_REQUIRED_PACKET`.

**Same-step generation eligibility** = trusted producer
(`FLOOR_FILM_CONTACT_EMIT.resolve` or `.predict`) **and**
`status[FAIL]==0` / `status[UNRESOLVED]==0` **and** frame match **and**
explicit `retentionPolicy.decisions`. Contact bits alone never create transfers.

Retention dispositions (`FLOOR_FILM_CONTACT_RETENTION`):

| Disposition | Effect |
| --- | --- |
| `retain` | bit must be set; emits `{id,from}` for the existing **optical** transfer owner |
| `bounce` | bit must be set; no transfer (contact ≠ film) |
| `in-flight` | rejects whole handoff (`contact-evidence-in-flight`) |

Also reject: missing retention policy, untrusted producer, rolled-back status,
step/count/pose mismatch, out-of-bounds particle index, retain/bounce without
contact, replayed `{revision,step}` via `priorContactEvidence` /
`ledger.contactEvidence`. Failures return empty `eligibleTransfers`; the
transfer adapter retains the incoming prior ledger and mass.

`id`/`from` remain **optical coarse|cap ledger ids**, not solver mass certificates.
Claims such as `volumeFrom:'solver-slot'`, `claimSolverVolume`, or
`authoritativeVolumeM3` reject as `solver-slot-volume-ownership-unavailable`.

Default owner exposes `floorContactBits === null`. No host readback in
gameplay; bits stay GPU-resident. Gameplay default unchanged.

## Particle slot lifecycle / volume ownership seam

Inspected producer: `rhi/liquid-fluid-gpu.mjs::LiquidFluidGpu` (see
`FLOOR_FILM_PARTICLE_SLOT_PRODUCER` and opt-in `particleSlotLifecycle`).

| Capability | Actual |
| --- | --- |
| Slot identity | Dense `0..count-1`; stable until `upload()` / dispose |
| Floor contact bits | Opt-in binding **8** only |
| Authoritative per-slot volume API | **null** (`density.mass`/`restDensity` are per-step uniforms) |
| Removal / retire / compact API | **null** (`count` changes only via `upload()`) |
| Invalidation | `upload`, dispose, `commitMotion` fail clears bits (no reuse) |

`resolveFloorFilmSlotVolumeOwnership` always returns `ownership: null` and empty
`eligibleSamples` for the current producer. Synthetic invent/infer/readback
paths are forbidden. A forged descriptor claiming both volume+removal APIs
fails closed as `solver-slot-volume-ownership-unverified` rather than issuing
samples. Render-mask `w=0` and transfer-ledger labels do **not** retire fluid
mass. Coordinator must add a real removal+volume ownership API before
slot-authored film samples can be issued.

## Wetting policy

Wetting stays an **explicit separate** input. Contact success does not imply
retained film volume. `wettingEligible` pretenses are rejected as
`wetting-eligibility-forbidden`.

## Checks And Open Gates

```text
node --test tests/water-floor-film-contact-evidence.test.mjs
node --test tests/water-floor-film-transfer.test.mjs
```

Node boundary + optional Naga via retained D/`AIR_WGSL_VALIDATOR` only.
No browser/GPU/install/deploy; native probe binary not rebuilt here. Open:
solver slot volume/removal ownership absent; contact ≠ retained film without
optical retention policy; no gameplay readback; live Vulkan probe / ordinary
gameplay GPU acceptance remain coordinator gates.
