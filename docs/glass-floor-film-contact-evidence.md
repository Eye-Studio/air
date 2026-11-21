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
`floorContactBits[i]!=0` are required.

**Gameplay retention producer (glassFloorFilm scene):**
`produceFloorFilmGameplayRetention` / GPU deposit flag
`FLOOR_FILM_DEPOSIT_GAMEPLAY_RETENTION` evaluate **same-step floor contact**,
**committed solver velocity** (full vector so vertical rebound counts), and
**grounded local Y** against a bounded settle threshold in **m/s**
(`FLOOR_FILM_SETTLE_SPEED_THRESHOLD_MPS = 0.05`, below ~g/120 free-fall). Authored
`particleVolumeM3` remains the sample volume. Bounce / in-flight stay live; the
producer does **not** mark every slot retained and does **not** invent synthetic
points or host-read GPU particles. Deposit binds committed velocities at storage
binding **8** (uniform + 8 storage, portable max). Default non-scene deposit still
uses explicit `requestBits` + `REQUEST_GATE` and stays separate from gameplay.

**Upload-epoch persistent append:** accepted staging slots and
`depositStatus[COUNT]` persist across solver steps until the next `upload()`.
`encodeFloorFilmDeposit` never sets `FLOOR_FILM_DEPOSIT_CLEAR`; mid-epoch
`clearCounters: true` is rejected so retired slots cannot be paired with a wiped
count that overwrites earlier staging entries. Capacity uses saturating
reservation (`atomicCompareExchangeWeak`): overflow increments the capacity
diagnostic and **leaves the particle live without growing accepted count**.
Authoritative epoch film volume is `acceptedCount * particleVolumeM3` (immutable
per-slot volume) via `floorFilmAcceptedVolumeM3` — not `atomicAdd(bitcast f32)`.
`upload()` coherently zeros inactive, shared request-bits scratch, status,
staging, and floor contact bits. **Owned private step+deposit batch:** encoding
a deposit-enabled solver step and/or `encodeFloorFilmDeposit` creates an
owner-private command encoder and returns an opaque `batch` handle (no raw
encoder/command buffer). `submitFloorFilmBatch(handle)` finishes that encoder
and calls `queue.submit` **before** releasing the upload/reset guard; finish or
submit failure permanently discards the private batch. `discardFloorFilmBatch(handle)`
abandons the private encoder permanently (cannot be finished later). `upload()`,
`dispose`, and default `step()`/`stepFrame()` reject while a deferred batch is
pending. Default `step()`/`stepFrame()` still create+submit their own encoders;
no default ABI change. **Encode request input** is a distinct immutable
batch-owned STORAGE snapshot in the returned uniforms batch (same transient
lifecycle as params) — never `queue.writeBuffer` into the shared
`_depositRequestBits` before submit (that let two steps in one submission see
the last payload, and absent input reuse prior data). Absent `requestBits` is
explicitly all-zero. Failed deposit preflight sets the fail bit only (no
staging/slot mutation). No native raw ABI change; no gameplay readback; no fake
results.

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
| Opt-in deposit owner | evidence + `assembleFloorFilmDepositMotion/Density` + deposit pass | motion 0..8; deposit pass 0..8 (≤8 storage) |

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
5. `encodeFloorFilmDeposit` (after committed step, same owner-private batch / queue order)
   binds a per-encode immutable request-bits snapshot, appends
   `{x,z,volumeM3,slot}` into the next free staging index for the upload epoch,
   then sets `slotInactive[i]=1` and `positions[i].w=0` only on success.
   Failed step status or missing contact bit skips retirement. Saturating
   capacity failure leaves the particle live without increasing accepted count.
   Gameplay flag adds committed-velocity settle + grounded-Y gates before
   staging; bounce/flight remain live.
   **Open same-step contact note:** shader already requires
   `status[0]==0` and `floorContactBits[i]!=0`, but host CLEAR of contact bits
   each motion step is caller-owned; stale bits across steps may still need
   later same-step enforcement if CLEAR is not always set.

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
| Authoritative volume | null | authored `particleVolumeM3`; epoch sum = count × volume |
| Removal / retire | null | `slotInactive` after accepted staging; `w=0` |
| Staging lifetime | n/a | persistent append until `upload()` |
| Density/motion | unchanged | assembled skips for `w==0` |
| Invalidation | upload/dispose/motion-fail bits | upload/dispose after owner `submitFloorFilmBatch` (finish+queue.submit) or permanent `discardFloorFilmBatch` of opaque handle |

## Opt-in deposit → thickness packet (owned private batch)

`createLiquidFluidGpu(..., { floorContactEvidence, floorFilmDeposit,
floorFilmDepositField: true, particleVolumeM3, depositField WGSL })` allocates
live/candidate thickness packets (`FLOOR_FILM_PACKET_BYTES`), 32B field status,
and working cells. Scene wiring uses `floorFilmScene:true` /
`encodeFloorFilmSceneFrame`. After `encodeFloorFilmDeposit` mints a one-use
`depositFieldReceipt`, `encodeFloorFilmDepositField` encodes on the **same**
owner-private batch (opaque handle; no encoder exposure; no CPU
readback):

1. `clearFloorFilmDepositField` — wipe provisional FAIL/BUILD/IDLE_SKIP plus
   candidate/working only; preserve CURRENT + revision/sample/grid identity
   lanes for the dirty gate; never sets CURRENT. Working clear spans
   `maxDeposits` (sample staging), not only `maxCells`.
2. `buildFloorFilmDepositField` — GPU dirty gate: when CURRENT live packet
   matches **accepted count**, **upload-epoch revision**, and **grid identity**
   (cellSize/floorY/maxCells/version), **skip** the fresh rebuild; if
   pose/scene alone differ, **metadata-only** header update on live (cells
   unchanged). Otherwise **fresh spill**: stage accepted sample keys into
   working, deterministic in-place **heapsort** by lexicographic `(iz,ix)`,
   then **reduce** consecutive equals — work **O(samples·log(samples))** with
   `samples≤maxDeposits≤8192`, replacing O(samples×cells) find+insert.
   Conservative volume sum; reject out-of-domain / volume mismatch / cell
   capacity (**fail closed**, never hide overflow); write **candidate**
   ray-ABI packet only. Never CPU readback; never reuse a stale optical
   packet when identity drifts. Floor ray packet ABI unchanged.
3. `publishFloorFilmDepositField` — copy candidate→live and set
   `fieldStatus[CURRENT]=1` **only** after a complete successful build;
   idle-skip / metadata-only leaves live untouched and reaffirms CURRENT;
   failures leave the prior live packet untouched and CURRENT cleared.

Packet layout matches `packFloorFilmThicknessPacket` /
`authenticateFloorFilmThicknessPacketWords` (same words the ray reader
authenticates). Deposit-field WGSL does **not** embed ray intersect math.
Host always encodes clear→build→publish; skip is GPU-side only.
`upload()` resets field status + seeds empty live packet (forces rebuild).
Working buffer binds the full deposit capacity for key staging. Host helpers:
`rhi/liquid-floor-film-publication-gpu.mjs`. Focused Node:
`tests/water-floor-film-deposit-render.test.mjs` (dense+sparse adversarial
CPU mirrors with compare budgets; optional Naga).

## Scene opt-in (deposit → optic draw)

**Entry / toggle:** browser `?glassSurface=sparse&glassFloorFilm=1` →
`createGlassLiquidRuntime({ floorFilmScene:true, isolatedComponents,
excludeIsolatedComponents, analyticCaps })` →
`encodeFloorFilmSceneFrame` (root+gameplay-settle deposit+field on owned batch)
→ `createGlassLiquidView({ sceneFloorFilmPacket, sceneFloorFilmFieldStatus })`
with `floorFilmOptics` + `floorFilmSceneAdmission` WGSL.

Defaults unchanged when the query flag is absent. Scene hands off
`floorFilmGameplayRetentionPolicy` (settle m/s, grounded local Y, authored
volume). Absent explicit `requestBits` under gameplay means no host veto (GPU
producer decides); default non-scene deposit still treats absent bits as
all-zero. Authored `particleVolumeM3` is the sample volume. Upload seeds a
valid **empty** live thickness packet so optic authenticate sees `cellCount=0`
(miss) until a successful field publish. Sparse
`skipInactiveSlots` excludes deposit-retired `w==0` particles from the
suspended/published surface. Coherence: failed field publish leaves prior live
packet (authoritative retained mass untouched) and clears `fieldStatus[CURRENT]`;
scene optics bind that status at binding 5 and **admit empty** when CURRENT=0
(GPU-only; no host discard of live mass). Host does not bind candidate/partial
packets. QA branded `qaFloorFilmSnapshot` ABI stays exclusive and unbound to
deposit-field CURRENT.

Helpers: `produceFloorFilmGameplayRetention`,
`classifyFloorFilmGameplayRetention`,
`packFloorFilmDepositRequestBitsFromRetention`,
`packEmptyFloorFilmThicknessPacket`, `encodeFloorFilmSceneFrame`.

## Renderer integration

Inactive solver slots: `committedPositions.w==0`, skipped by sparse geometric
`budget.w` when `skipInactiveSlots` / scene opt-in. Scene optic binder accepts
the private GPU deposit-field live packet at binding 4 **and** deposit-field
status at binding 5 (CURRENT admission; mutually exclusive with QA branded
`qaFloorFilmSnapshot`). Stale/fail/reset (CURRENT=0) ⇒ coherent empty film
optics without wiping retained live cells. `liquid-floor-film-mask` remains a
separate render-only staging path. Do not claim puddle/image/FPS acceptance.

## Browser GPU pour acceptance (gameplay retention)

QA-only extension of `/tests/glass-pour-gpu.html` (no production host edits) for
commit **521557bde** real gameplay retention — not fixture `requestBits`
deposits.

| Query | Role |
| --- | --- |
| `?film=1` or `?glassFloorFilm=1` | Sparse runtime + `floorFilmScene` gameplay retention pour |
| `&optics=1` | Same-pose paired offscreen optics ON (`sceneFloorFilmPacket` + `sceneFloorFilmFieldStatus` CURRENT admission) vs OFF (no film bind); shared suspended field |
| `&compare=1` | Baseline sparse+caps (no film) vs candidate film submit+completion wall |

Method: actual `pourIntent` tilt (lift → quarter-turn → rest), GPU pose commit
via sparse feedback, QA readback of deposit-field status + live packet +
inactive `w==0` slots. Gates: **initial empty → retained after pour →
persistent through resting**, accounting via
`acceptedCount * particleVolumeM3`. Optional optics gate is **fail closed**:
`evaluateOpticsFilmEvidence` accepts only (a) `dedicatedFilmHitPixels >= 1` or
(b) same-pose paired ON/OFF with `identicalSuspendedField` and
`differingPixels >= minDifferingPixels`. **`nonBlackPixels` and
`continuityWater`/`liquid` diagnostic proxies do not identify floor film** and
must not pass the optics gate. Duration fields are scoped submit/completion
walls (or timestamp-query view ms) — **never** labeled FPS for
synthetic/offscreen.

```text
# Serve repo root, then open in a WebGPU browser (isolated runner OK):
/tests/glass-pour-gpu.html?film=1
/tests/glass-pour-gpu.html?film=1&optics=1
/tests/glass-pour-gpu.html?film=1&optics=1&compare=1
node --test tests/glass-pour-diagnostic.test.mjs
```

Helpers: `evaluateGameplayRetentionPour`, `evaluateOpticsFilmEvidence`,
`countDifferingRgbPixels` in `tests/glass-pour-gpu.mjs`.

## Checks And Open Gates

```text
node --test tests/water-floor-film-contact-evidence.test.mjs
node --test tests/water-floor-film-deposit.test.mjs
node --test tests/water-floor-film-deposit-render.test.mjs
node --test tests/glass-optic-abi.test.mjs
node --test tests/water-floor-film-transfer.test.mjs
node --test tests/glass-pour-diagnostic.test.mjs
```

Node boundary + optional Naga via retained D/`AIR_WGSL_VALIDATOR` only.
Deposit / deposit-field / scene-opt-in tests mock the WebGPU device (no shader
execution). Idle dirty-gate contracts are source/host-encode only (dry skip,
rebuild, unchanged vs changed grid, upload reset); not GPU timing. Fresh-spill
algorithm contracts (stage+heapsort+reduce, dense/sparse compare budgets,
overflow fail-closed) are CPU/source only. No deploy. No rendered puddle /
presentation-FPS claim. Fresh rebuild bound is O(samples·log(samples)); GPU
wall-time and visual puddle gates remain **OPEN**.

**Evidence levels for gameplay-retention pour QA (this allowlist batch):**
- Source: page/helpers extended (`tests/glass-pour-gpu.html|.mjs`, this doc).
- Compile/CPU: `node --test tests/glass-pour-diagnostic.test.mjs` (incl. optics
  negatives: lit-scene nonBlack; suspended-water-only continuityWater/liquid;
  dedicated-hit and paired ON/OFF positives; incomplete paired reject).
- GPU / visual / measured duration: **NOT RUN** here (no GPU commands; no user
  tabs; no deploy). Runtime optics/visual gate remains **OPEN** until
  `/tests/glass-pour-gpu.html?film=1&optics=1` produces a receipt with
  dedicated film hits or qualifying paired ON/OFF pixel difference.

**Open seams:** `resolveFloorFilmSlotVolumeOwnership` still
`solver-slot-volume-ownership-unverified` (engine file outside this allowlist);
live Vulkan deposit/field/optic witness; optional later same-step contact-bit
CLEAR enforcement; browser gameplay-retention pour GPU receipt pending;
dedicated film-hit counter path still unused by refractive capture (paired
ON/OFF is the shipped QA path when `optics=1`).

## Integration acceptance — fb2ad63d8 (2026-11-21, air_validator)

Revision: `fb2ad63d8e5da18ea468a575e8db7fa93a15af87` (worktree HEAD). Docs-only
update; no app edits; no GPU/browser/deploy; no `npm install`.

### Environment / deps

- `node_modules` **absent**. Exact missing packages (would require install;
  not run): dependency `jolt-physics`; devDependencies `esbuild`,
  `fbx-parser`, `fbx2gltf`, `geotiff`, `javascript-obfuscator`, `jpeg-js`,
  `jsdom`, `pngjs`, `proj4`, `three`.
- Focused Node suites below used only `node:` builtins + in-tree sources;
  **no** `npm run build` / asset prep / Cargo / C writes.

### Verified counts (source / mock-device / assembly only)

| Check | Result |
| --- | --- |
| `node native/tools/validate-pro-passes.mjs` | **PASS** — all passes assembled (incl. `glass`) |
| Allowlist: contact + deposit + deposit-render + transfer + pour optics diagnostics | **60/60 pass**, 0 fail/skip |
| Default glass runtime `tests/glass-liquid-runtime.test.mjs` (incl. certified actual-shader fetch wiring) | **21/21 pass** |
| Sparse/actual WGSL + floor/contact/view/ray/publication adjuncts | **77/77 pass**, **3 skip** (optional Naga/Dawn absent) |
| Combined focused Node above | **158 pass / 0 fail / 3 skip** |

Evidence levels: **source + Node mock-device + assembly (+ optional Naga where present)**. Not GPU execution, not visual, not measured FPS.

### Biggest integration defect

CPU `resolveFloorFilmSlotVolumeOwnership`
(`engine/water/floor-film-contact-evidence.mjs`) remains permanently
fail-closed: even when a lifecycle claims both removal+volume APIs it returns
`solver-slot-volume-ownership-unverified` and never issues samples. Opt-in
`LiquidFluidGpu` deposit expose volume/removal, but the eligibility/transfer
adapter does not consume those APIs — ledger cannot auto-issue from solver
slots. Separate: browser gameplay-retention pour GPU/optics receipt still
**OPEN** (`/tests/glass-pour-gpu.html?film=1&optics=1` not run here).

### Unresolved runtime gates

- GPU deposit / field / optic execution and pour receipt: **OPEN**
- Visual puddle / presentation-FPS: **OPEN**
- `npm run build` / native Naga host check: **not run** (missing
  `node_modules`; install forbidden in this task)
- Dawn witness (`AIR_FLOOR_FILM_GPU=1`) / D validator: skipped/absent

## Bounded esbuild link smoke — 6c267a94a (2026-11-21, air_validator)

Docs-only; no app edits; no `npm install`; no `npm run build` / assets / browser /
GPU / deploy. Local `node_modules` absent. Used **read-only** preinstalled
esbuild **0.25.12** from `C:/Users/f-sai/dev/gl/node_modules` via
`createRequire` + `nodePaths` (also resolves `three` for `modules.mjs`).
`jolt-physics` left **external**. `write: false` only (no dist writes).

### Exact command / scope

Scratch driver (D: only): `node D:/Air-QA-Temp-20261120/glass-pour-bundle-smoke-check.mjs`
equivalent API:

```text
esbuild.build({
  absWorkingDir: <worktree>,
  entryPoints: ['env/browser/glass-liquid.mjs' | 'env/browser/modules.mjs'],
  bundle: true, write: false, format: 'esm', platform: 'browser',
  target: ['es2020'], minify: false, nodePaths: ['C:/Users/f-sai/dev/gl/node_modules'],
  external: ['jolt-physics'],
})
esbuild.transform(env/browser/app.js)  // classic IIFE entry; not ESM-bundled here
```

**Not run:** full `npm run build` / prebuild / obfuscation / asset cook / Cargo /
Naga / WebGPU.

### Results (code-link only)

| Check | Result |
| --- | --- |
| `glass-liquid.mjs` bundle | **PASS** 402154 B, 0 warnings; marks `glassFloorFilm` / `floorFilmScene` / `liquid-floor-film-deposit` |
| `modules.mjs` (imports `./glass-liquid.mjs`) | **PASS** 2129311 B, 0 warnings; same opt-in marks present |
| `app.js` transform | **PASS** 189988 B; early `selectedScene === 'glass-liquid'` gate present |
| Newly fetched WGSL paths (18 under `shaders/compute/`) | **all exist** (contact/motion/density/frame/root/surface + sparse trio + isolation/joint/tags/caps + deposit/deposit-field + mass-cap(+ray) + floor-film-ray) |
| Browser opt-in reachability (source) | menu `data-scene-id="glass-liquid"` → `modules.mjs` → `glass-liquid.mjs`; query `?glassSurface=sparse&glassFloorFilm=1`; `app.js` returns closed for glass scene |

Evidence levels: **source path existence + esbuild link/transform**. Not GPU,
not visual, not measured performance. Full release build **not run**.

### Unresolved runtime gates (unchanged)

- Browser/GPU pour + optics receipt: **OPEN**
- Visual puddle / presentation-FPS: **OPEN**
- `npm run build` / native Naga / Dawn witness: **not run**
