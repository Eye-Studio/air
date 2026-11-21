# Glass Floor Film Contact Eligibility And Solver Deposit

Pure evidence/adapter for floor-film **input eligibility** against the existing
contact solver path, plus opt-in **real GPU solver retirement/deposit** on
`LiquidFluidGpu`. Not proximity inference, forced probe `p2`, wetting, GPU
readback in gameplay, or ordinary renderer acceptance.

## Verdict

**Opt-in committed GPU floor-contact evidence is implemented**, and the QA
**committed → transfer handoff** still requires explicit retention policy plus
same-step committed state. Canonical raw `shaders/compute/liquid-motion.wgsl`
preserves the prior motion pipeline ABI (bindings **0..7** only) so
`native/src/bin/liquid-motion-probe.rs` can concatenate contact+motion raw
without storage binding 8. Default `createLiquidFluidGpu` uses that raw (strip
is a no-op on clean markers). Opt-in
`createLiquidFluidGpu(..., { floorContactEvidence: true })` calls
`assembleFloorContactEvidence(motion)` to inject binding 8 + write sites at
`/*FLOOR_CONTACT_EVIDENCE_**/` markers (still ≤8 storage buffers).

**Opt-in solver deposit/retirement** (this milestone): 
`createLiquidFluidGpu(..., { floorContactEvidence: true, floorFilmDeposit: true,
particleVolumeM3, depositCapacity?, deposit WGSL })` assembles inactive skips in
motion/density (`position.w==0`), allocates a bounded deposit staging buffer +
`slotInactive`, and exposes `encodeFloorFilmDeposit`. A slot is marked inactive
**only after** its **authored** `particleVolumeM3` (not visual radius) is written
into accepted deposit staging. Same-step aggregate `status[0]==0` and
`floorContactBits[i]!=0` are required. Capacity overflow increments a diagnostic
counter and **leaves the particle live**. Upload resets inactive/request/status
accounting. No native raw ABI change; no gameplay readback; no fake results.

Module (eligibility CPU): `engine/water/floor-film-contact-evidence.mjs`.
Deposit WGSL: `shaders/compute/liquid-floor-film-deposit.wgsl`.
Focused Node: `tests/water-floor-film-contact-evidence.test.mjs`,
`tests/water-floor-film-deposit.test.mjs`.

## Portable ABI scope

| Consumer | Motion WGSL | Storage bindings |
| --- | --- | --- |
| Canonical raw / native probe concat | file as checked in | 0..7 |
| Default fluid owner | `stripFloorContactEvidence` + strip deposit | 0..7 |
| Opt-in evidence owner | `assembleFloorContactEvidence` | 0..8 |
| Opt-in deposit owner | evidence + `assembleFloorFilmDepositMotion/Density` + deposit pass | motion 0..8; deposit pass 0..7 |

`GlassContactResult.floorContact` remains a **result field** in
`liquid-glass-contact.wgsl` (not a storage binding). Raw motion ignores it;
assembled motion may OR it into `floorContactBits`.

## Trace: `resolveLiquidWorldContact` → commit → deposit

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
   into `floorContactBits[i]`. Deposit-assembled predict skips `w==0` slots.
   `commitMotion` clears bits on motion fail/rollback and still republishes
   prior poses (inactive `w==0` preserved). `motionStatus` remains
   **16 bytes / 4×u32**.
5. `encodeFloorFilmDeposit` (after committed step, same encoder/queue order)
   stages `{x,z,volumeM3,slot}` then sets `slotInactive[i]=1` and
   `positions[i].w=0` only on success. Failed step status or missing contact
   bit skips retirement. Failed staging capacity leaves the particle live.

## Committed packet + retention handoff

Pairing with the transfer ledger (`handoffCommittedFloorFilmTransfer` →
`commitFloorFilmTransfer`) needs same `revision` / `sceneId` / `pose` / `step` /
`count` plus `particleFloorContactBits` and aggregate status fail/unresolved
zero before accept. See `FLOOR_FILM_CONTACT_REQUIRED_PACKET`.

Retention dispositions remain optical ledger eligibility unless the coordinator
wires deposit staging samples into film publication. Contact bits alone never
create transfers. Wetting stays a separate explicit input.

CPU adapter `resolveFloorFilmSlotVolumeOwnership` still refuses synthetic
issuance and forged descriptors (`solver-slot-volume-ownership-unverified`).
Real volume/removal handles are on opt-in `LiquidFluidGpu.particleSlotLifecycle`
when `floorFilmDeposit` is enabled.

## Particle slot lifecycle / volume ownership

| Capability | Evidence-only | Deposit opt-in |
| --- | --- | --- |
| Slot identity | Dense `0..count-1` | same |
| Floor contact bits | Binding **8** | Binding **8** |
| Authoritative volume | null | authored `particleVolumeM3` |
| Removal / retire | null | `slotInactive` after accepted staging; `w=0` |
| Density/motion | unchanged | assembled skips for `w==0` |
| Invalidation | upload/dispose/motion-fail bits | upload/dispose/reset accounting |

## Renderer integration (outstanding)

Inactive solver slots are distinguishable as `committedPositions.w==0`.
**Outstanding:** ordinary glass surface/renderer consumers are not yet wired to
skip those slots end-to-end; `liquid-floor-film-mask` remains render-only
staging and does not itself retire solver mass. Do not claim puddle/image/FPS
acceptance from this deposit owner alone.

## Checks And Open Gates

```text
node --test tests/water-floor-film-contact-evidence.test.mjs
node --test tests/water-floor-film-deposit.test.mjs
node --test tests/water-floor-film-transfer.test.mjs
```

Node boundary + optional Naga via retained D/`AIR_WGSL_VALIDATOR` only.
No browser/GPU/install/deploy; native probe binary not rebuilt here. Open:
CPU eligibility adapter sample issuance; ordinary renderer/surface integration;
live Vulkan deposit witness; gameplay activation.
