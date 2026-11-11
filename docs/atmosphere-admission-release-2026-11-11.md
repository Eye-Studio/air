# Finite Atmosphere Query Admission

The ordinary browser enables `EngineAtmosphereQueryBudget.DEFAULT_ERROR` for
Earth/Rocket entries with global relief, no water/forced primary transmission
and no precision QA. `?atmosphereQueryBudget=0` preserves a diagnostic opt-out.
RHI constructors remain default0 for other hosts. Lab, lake, forest and orbit
entry defaults do not opt in. Cloud/cooperative banks retain canonical source.

`shaders/webgpu/ray-atmosphere-query-budget.js` is the shared implementation.
It retains12extinction steps, densities, terrain packets, actual retained
visibility rays and direct surface shadows. Near grazing Sun only, finite
primary segments can replace a visibility query with its positive unoccluded
contribution when it fits a conservative fixed-point radiometric ledger.
Maximum requested unexposed budget1e-4, quarter spendable after conditional F32
and glow reserves. Real-arithmetic positive bias is bounded; this is NOT exact
visibility or a universal F32 proof. No added GPU binding, texture or pass.

Native `assemble-shaders.mjs` loads the SAME builder and constant for the
world-dry-relief atmosphere profile. Lab/world-dry/world-water and generic
exports remain canonical. The profile test compares exact generated source and
validates the actual bounded native module with Naga. Native GPU/window parity
is not established by this build check.

Actual RTX3060Ti/D3D12 owner26760,335.659423s, terminal0/no GPU errors. Single
real production RHI/device with frozen Rocket geometry/v4terrain/camera,
512x320 render/1024x640 display. Only atmosphere pipeline alternates ABBAAB;
six4frame cohorts/state exclude first/cohort,9samples/role. All12states pass
existing median AND P95<=1.05 nonregression; all compared HDR/final frames exact.
At0deg Sun, ground whole frame336.658432->2.818048ms; horizon200.933376->93.978624ms;
sky30.932992->30.998528ms. This does not establish100FPS, ordinary browser FPS,
other devices, native-window speed, high-ISO/path/smoke or every scene/state.

Independent raw verifier and immutable evidence are on research branch
codex/packed-light-shadow-release: docs/atmosphere-query-budget-2026-11-11.md,
tools/atmosphere-budget-evidence.mjs and docs/evidence/atmosphere-query-budget-20261111/.
Archive17765054bytes SHA2561978f1cc8096e6833d1b2933e9f0efa7c2022135275cd2c6a4c080b6ba9964fb.
It preserves the rejected sequential5.297% sky comparison and both failed
component-timestamp owners, not relabeled as passes. Whole-frame pairing was
needed because microsecond pass intervals quantize to zero on this host.

Selected final suite3649total/3638PASS/11skip/0fail67.130s; assemblyPASS, actual
bounded native WGSL NagaPASS. Initial3integration test failures were missing
mock API/current native-source expectations; later transmission-control mock
also needed its existing status API. Tests now exercise positive/negative
browser admission and exact shared native generation, without altering old pins.
Build/publication delivery belongs in a separate receipt once completed.

Dark-empty metering is a separate fix described in exposure-dark-empty-2026-11-11.md.
Neither change resolves the full platform-parity goal. Existing user Chrome
tabs were not controlled; no TLS/security bypass or duplicated Telegram test.
