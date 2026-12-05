# Rocket Relief v4 Browser Baseline (2026-12-05)

## Scope And Limits

Internal evidence for coordinator acceptance only. **Not** shipped behavior, a
production default, deployment, or a fix claim. Public catalog revision
**d8158a8f4**. Source worktree **2549cebf9** (synthetic Dawn numeric witness
below). Ordinary Rocket can select an adaptive bank for compatible packets;
explicit cohort overrides remain loopback QA-only
([`env/browser/relief-source-policy.mjs`](../env/browser/relief-source-policy.mjs)).

## Observed Rocket Session (Same IAB Tab)

Scene: ordinary **Rocket** parked, document **visible**, `focus=true`.
Ray pass: internal **524×413**, display **1048×826**, `pixelScale` **2**,
mono upscaler. Atmosphere **ready**; reflections **ready** / glossy **idle** /
indirect **idle** on both sides before measurements.

**Before** adaptive swap (active `single-point-v3`, packet schema **3**): GPU
median **13.89** ms, p95 **14.42** ms; whole-scene median **13.90** ms, p95
**18.01** ms; HUD ~**72** fps.

**After** real **v4** payload with `point-pair-v3-v4` bank **ready**, schema **4**,
camera-point field active, **>120** fresh whole-frame GPU samples (no truncated
pass set): GPU median **22.90** ms, p95 **25.56** ms; scene median **22.85** ms,
p95 **27.91** ms; CPU median **1.40** ms; HUD ~**44** fps. No sustained ~3 fps
stall observed in this parked pass. **Not** randomized A/B; prior single-point
interval precedes pair interval on one tab. GPU adapter identity is **not**
asserted from IAB UI text alone.

Shader-checklist preparation elapsed (host compile + pipeline create, **not**
per-frame GPU): `directLighting` **101.355** s at boot vs **194.026** s under
pair; `glassLighting` **107.555** s vs **217.351** s; pair `specularLighting`
**205.372** s. These are diagnostic observations, not paired cold-start proof.

## Target Relief Bank Readiness (Source)

RHI keeps **per-capability pipeline banks** (`bankFor` in
[`rhi/webgpu-pro-pipelines.js`](../rhi/webgpu-pro-pipelines.js)). A bank is
**prepared** when `reliefBankReady` — every pass in `requiredCloudPasses()` has
a pipeline on that bank — not when packet bytes alone arrive.

`getReliefSourceStatus()` exposes:

- `current` — active bank capability (`activeBank.reliefSourceCapability`).
- `requested` — capability lease in flight (`reliefRequested`).
- `state` — `ready` only when **active** bank equals the **target** bank **and**
  publication preconditions hold; otherwise `prepared`, `compiling`, `queued`,
  `error`, or `unrequested`. A terminal checklist row does **not** by itself
  mean `state: ready`.
- `preparation[]` — immutable snapshot for the **target** bank (`target.preparationSnapshot`).

`prepareReliefSourceCapability` commits by swapping `activeBank`, `pipelines`,
and `transportGraphs` together; rollback is generation-guarded. Packet/schema
selection and GPU bind publication stay in RHI/data transactions
([`rhi/webgpu.js`](../rhi/webgpu.js),
[`tests/relief-cohort-rhi.test.mjs`](../tests/relief-cohort-rhi.test.mjs)). Compiled
banks may be **reused** on later v3↔v4 transitions (adaptive policy); reuse
does not waive whole-frame cost gates.

**Cache limits:** shared `pipelineCache` collapses shader vs pipeline stages in
HUD (`combined-cache`). Checklist ms exclude encoder GPU time and frame pass
timestamps. Cross-tab compiler/session cache is uncontrolled unless explicitly
pinned in the gate protocol.

## Historical Gates Referenced

| Gate | Result | Doc |
| --- | --- | --- |
| Forced pair on fixed v3 planet-shadows frame | **FAIL** median (>2% slower) | [point-pair-frame-cost](point-pair-frame-cost-2026-10-31.md) |
| Adaptive bank policy + mocked reuse | Source/tests PASS; live cost OPEN | same + [point-pair-relief-host](point-pair-relief-host-2026-10-31.md) |
| Live v3→v4 source publication (cohort) | Byte-equal compile log; startup still open | [point-pair-relief-host](point-pair-relief-host-2026-10-31.md) |
| Actor-coordinate reuse Dawn fixture | **8160** u32 exact; timestamps **no** B<A | [point-pair-relief-source](point-pair-relief-source-2026-10-31.md) |

## Synthetic Dawn Numeric (2549cebf9)

Worktree **2549cebf9**: optional `bench-point-pair-dawn.mjs` warm **A/B/A** on
one staged v4 fixture (**80** control / **40** candidate dispatches). Median GPU
timestamp **0.917504→1.048576** ms; p95 **3.145728→3.866624** ms — coarse
resolution, **no** evidence of improvement vs control. Exact readback (**8160**
`u32`) is the proven equality gate. **Rejected for promotion** of
`point-pair-actor-coordinate-reuse`; production registration and authentic
Rocket flight cost remain **OPEN**.

## Headless Post-Ready Witness (Tool-Only)

Stage paired Rocket harness samples **without** editing dirty research
`tools/rocket-rhi-frame-gpu.mjs` trees. Archived reference run:
`D:/Air-QA-Temp-20261120/rocket-specular-loop-hdr-run6-combined/pair-bootstrap.json`
(final `source.state` **unrequested**, `current` **point-pair-v3-v4**, core/reflection
**ready**; GPU rows use **`{gpuFrameMs,gpuPassMs,gpuPassTruncated}`**, not `.passes`).

1. Read-only pin:
   `D:/Air-QA-Temp-20261120/rocket-specular-loop-hdr-run6-combined/source-tools__rocket-rhi-frame-gpu.mjs`
   (SHA256 **fc38b2e00e360dac991abbed4b5675ffbdc9f1aa6495172add78370c055c32a3**).
2. In Node, `assertPinnedRocketRhiFrameHarness(source)` then
   `applyRocketPostReadyWitness(source)` from
   [`tools/candidates/rocket-post-ready-witness.mjs`](../tools/candidates/rocket-post-ready-witness.mjs);
   write the returned string to a **staged** path outside the live tree.
3. Run the staged harness with `AIR_ROCKET_PAIR_BOOTSTRAP=1` and opt-in
   `AIR_ROCKET_POST_READY_WITNESS=1`. Default staged source (step 2 skipped)
   is byte-identical to the pin and performs no witness work.
4. **Bounded timeouts (staged witness + pair only, ms):** pinned harness keeps
   **420000** prep assert and **900000** `runOwnedProcess` pair-bootstrap owner.
   Step-2 transform also sets witness prep **660000**, witness owned-child **810000**
   (`AIR_ROCKET_POST_READY_WITNESS=1`), leaving **150000** for **8** warmup +
   **120** measured draws before child SIGKILL. Parent harness still writes
   `owner.json`/logs via [`owned-process-deadline.mjs`](../tools/helpers/owned-process-deadline.mjs)
   on child close. Outer `stage-rocket-post-ready-control.mjs --run` `spawnSync`
   ceiling **840000** (30s after child owner); **900000** worker slot reserves
   **60000** for staging launch overhead and `baseline-report.json` — **not** a
   hard guarantee the OS finishes teardown if outer `ETIMEDOUT` fires first.
5. After v4 packet commit, stable `core` **`ready`** and reflection **`base: ready`**,
   relief **`current: point-pair-v3-v4`**, **`requested: null`**, and **`state` not**
   `queued`/`prepared`/`compiling`/`error` ( **`unrequested` is valid** — do not
   require `state: ready` only). **8** warmup `draw(true)` frames (excluded), then
   **120** serial measured frames: host/readiness checks immediately before each draw,
   `draw(true)` + `awaitSamples`, one owned sample, no host-flag mutation. Each sample
   must have **nonzero finite** `gpuFrameMs`, **`gpuPassTruncated === false`**, and
   every `requiredPassLabels` entry **present** with finite **nonnegative** ms on
   **each** of the **120** rows (quantized **0** is a timed encoded pass, not a
   missing label). **Per-row > 0** is **not** required on short reflection/Glass
   stages; obligated `timedReflectionLabels` must show **positive summed** ms over
   the full series (`passDiagnostics` zeroCount/sum/mean recomputed from raw
   rows). Reject all-zero obligated series, absent labels, truncation, nonfinite
   values, or incomplete row count. Staging binds
   `AIR_ROCKET_POST_READY_TRANSMISSION_PROFILE` and writes `transmissionProfile`
   into `pair-post-ready-witness.json`; report validation fails closed when the
   profile is missing or disagrees with the receipt/env.

**Transmission profiles (source-verified, not timestamp inference):**

| Profile | Harness/RHI admission | Post-ready pass contract | Product flight |
| --- | --- | --- | --- |
| `no-primary-transmission` | Pinned harness `primaryTransmission:false,primaryWater:false` (e.g. line **1106**) **and** `AirGlassRelease` `reflectionPassOrder` glass filter (line **366**) | Core trace/direct/atmosphere per-row; **specular** expand/solar **series sum > 0** (row zeros allowed); **no** positive `glass-tiled-light-transport` on any row | **Diagnostic archive** for run5 control and matched A/B only; **not** Glass/HDR/pacing flight acceptance |
| `primary-transmission` | Explicit transmission-enabled harness/RHI (separate staged receipt) | Above **plus** `glass-tiled-light-transport` **series sum > 0** | Retains strict obligated Glass evidence for product-oriented witness |

`verifyNoPrimaryTransmissionProfileSources` in
[`tools/candidates/rocket-post-ready-witness.mjs`](../tools/candidates/rocket-post-ready-witness.mjs)
checks both anchors before staging; [`tools/stage-rocket-post-ready-control.mjs`](../tools/stage-rocket-post-ready-control.mjs)
embeds the profile in the patched witness block and `staging-receipt.json`.

**12000-frame bootstrap cap:** pinned pair-bootstrap loop still asserts
`frames.length<12000` (line **2117**). Fast draw cadence could hit that assert
before witness sampling even while prep time stays under the witness bootstrap
budget; distinct from outer `ETIMEDOUT` / owner SIGKILL ordering above.

Writes `pair-post-ready-witness.json` (`summarizeMs`, `passDiagnostics`, raw rows;
artifact saved **before** series assertions so aggregate failures retain the
series). Offline verifier
[`assertPostReadyWitnessGpuSeries`](../tools/candidates/rocket-post-ready-witness.mjs)
mirrors the staged harness rules. **Headless** RHI timing, not browser HUD FPS.

Offline contract tests (source + archived JSON fixtures, no GPU):
[`tests/rocket-post-ready-witness.test.mjs`](../tests/rocket-post-ready-witness.test.mjs).

## Run5 Control Baseline Staging (2026-12-05)

Authored **control** archive (not candidate):
`D:/Air-QA-Temp-20261120/rocket-specular-loop-hdr-run5-control` —
`global-relief.bin` SHA **af4ac1fa…3b67**, provenance **170** pins on
`D:/AirGlassRelease`, archived WGSL prefixes **2ed0bde5** (direct) /
**8a37de05** (specular). Harness tools source (read-only):
`C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl`; pin unchanged
**fc38b2e0…c32a3**. Read-only `pngjs`/`esbuild`/`@esbuild/win32-x64` from
`D:/AirOrbitB639Run-20261130/web-deps-20261201` (no install). Disposable
staging under `D:/AirV4NumericQA/.air-agents/rocket-post-ready-control-<id>`
cap **300 MiB**.

Bounded stage + one baseline launch:
[`tools/stage-rocket-post-ready-control.mjs`](../tools/stage-rocket-post-ready-control.mjs)
copies pinned `tools/`, applies witness + isolated
`gpuStagePerf=specular` on the staged harness only, then (with `--run`) spawns
`node --use-system-ca` with Dawn
`D:/AirBmngSeamQA/output-lens-dawn-20261202/node_modules/webgpu/index.js`
(D3D12 inside harness), RHI root `D:/AirGlassRelease`, origin
`https://localhost:4198/` using **Windows system CAs** (parent
`node --use-system-ca` plus inherited `NODE_OPTIONS=--use-system-ca` for the
harness-owned child; stock fetch **200**; **`NODE_TLS_REJECT_UNAUTHORIZED=0`
aborts**).
Env from archived `input-settings.json`: `AIR_ROCKET_PAIR_BOOTSTRAP=1`,
`AIR_ROCKET_UI_LIGHTING=1`, `AIR_ROCKET_CAMERA_RESIDENCY=1`,
`AIR_ROCKET_VIEW_SWEEP=1` (required harness admission for authored UI
lighting), `AIR_ROCKET_POST_READY_WITNESS=1`, `AIR_PIPELINE_TIMING=1` when
`compilation-timeline.json` is present. **Not** browser HUD FPS.

```text
cd D:/AirV4NumericQA/.air-agents/worktrees/rocket-post-ready-trusted-control-2b3388c18-bc11229f
node --test tests/rocket-post-ready-witness.test.mjs
node tools/stage-rocket-post-ready-control.mjs
node tools/stage-rocket-post-ready-control.mjs --run
```

**Validator trusted-control 2026-12-05 (94e8d9fee9):** offline contract **PASS**;
GPU compile **PASS**; runtime **FAIL** `Bootstrap preparation deadline` at
**511.4 s** before witness (prior contract revision).

**Validator quantized-pass offline repair (1816cb9c5, no GPU):** per-row solar
**0** ms allowed when **series sum > 0**; `cf7a199c73` compiled (~357 s) then
failed the superseded per-row solar **> 0** gate (neighbor **0.131072** ms).

**Validator quantized-control-execute 2026-12-05 (7f28c97d2):** one
`stage-rocket-post-ready-control.mjs --run` **PASS** — staging
`.air-agents/rocket-post-ready-control-3adb3b6d1f` (`baseline-report.json`,
**7.26** MiB, retained). Owner **pid 31704** exit **0**, **374970** ms,
`deadlineExpired: false`. Trusted `https://localhost:4198/` (**200**, system CA).
Profile **`no-primary-transmission`** (`profileCheck.ok`). Hashes: relief
**af4ac1fa…3b67**; harness pin **fc38b2e0…c32a3**; patched harness
**45bb5e03…5f19**; WGSL direct **2ed0bde5…9cbd** / specular **8a37de05…aca42**.
Witness **120** owned samples (`acceptance.complete`); GPU median **10.224** ms,
p95 **11.665** ms (`pair-post-ready-witness.json` + offline recompute).
`passDiagnostics`: all **`requiredPassLabels`** on every row; obligated
**specularExpand** sum **18.35** ms; **specularSolarLighting** sum **2.818** ms
(**88** row zeros, aggregate **> 0**); **no** positive glass. Probe
`report.json` **`passed: true`** (headless diagnostic archive only).

**Validator transmission-profile 2026-12-05 (d2aac49144):** authoritative
completed GPU attempt — owner exit **1** at **393 s** (`deadlineExpired: false`);
WGSL pipeline walls direct **117.5672 s**, specular hashes **124.3437 s** /
**86.6905 s**; `final-progress` last GPU row has direct/atmosphere/specular
stage labels, **no** glass. **Contract miss (corrected offline):** witness
required `glass-tiled-light-transport` despite `no-primary-transmission`
admission — first post-ready row failed `missing pass label glass-tiled-light-transport`;
no **120** samples. Re-run required after profile binding; **not** post-ready
acceptance. Staging: `.air-agents/rocket-post-ready-control-d2aac49144`.

## Next Acceptance Gate (Runtime)

Run5 **control** headless post-ready witness under **`no-primary-transmission`**
is **CLOSED** on **7f28c97d2** (staging above). Remaining runtime work:

- Matched **browser** settings (focus, resolution, upscaler, reflection demands).
- **`primary-transmission`** profile witness when product Glass evidence is required.
- Candidate A/B under the same staged contract (not executed here).
- Declared bounds **before** results (carry forward frame-cost policy from
  [point-pair-frame-cost](point-pair-frame-cost-2026-10-31.md) where applicable).
- **Exact** geometry **and** HDR ROI — not JPEG display parity alone.
- Single stage scope; no raw artifact dumps in public docs.

**Still OPEN:** sustained flight, history/HDR pairing, native parity, public
default, Rocket **3 FPS** root cause, numeric v4 GPU equivalence independent of
publication timing, and representative whole-frame acceptance under adaptive
policy.
