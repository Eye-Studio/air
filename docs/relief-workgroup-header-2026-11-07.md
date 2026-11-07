# Workgroup Header Preflight

## Predeclared Scope And Gates

Only exact captured dry single-point Solar f811fd5d... in qualified regional
Expand capture9a623739... is eligible. An additional local_invocation_index
builtin selects lane0, which calls the UNCHANGED globalReliefHeaderOk. Its result
is written once to a workgroup bool, then ALL64 lanes execute workgroupBarrier
before ANY pixel/record/Z/material eligibility return. globalReliefEnabled reads
the shared result afterward. No barrier occurs in a ray-dependent function.

This is distinct from rejected invocation-private header caching: validation
moves out of every ray helper into the compute entry, not behind another cached
private branch inside the root. No field, geometry, precision, sample/iteration
budget, resource binding, dispatch grid or floating expression is changed.

Exact source has one 8x8x1 compute entry. Header reads only readonly input18 and
constants; it has no per-lane/uniform/camera dependency and does not recurse
through globalReliefEnabled. Fixed capture/replay supplies one immutable input
allocation with no output alias. Read-only WGSL alone is not a general host
ownership proof. Header helper early returns return to lane0's call site, not
from the entry before synchronization. Shared state is rewritten by its leader
for every group/dispatch; it does not survive as a world/source cache.

Before any ordinary admission require: strict source/entry/workgroup/callers,
reversible surgery and unchanged other functions/payload/other four stages;
Naga uniformity validation; partial/odd tiles, inactive groups, invalid/short
headers, valid-invalid-valid dispatches and omitted-preflight controls. Models
alone are not actual GPU synchronization/image acceptance.

Compile gate: >=20% lower same-package Dawn0.6.2 D3D12 Solar pipeline time
against BOTH surrounding controls, unchanged flags/cache/security policy.
First-control failure closes the candidate without needless after/native matrix.
If compile gate passes, require actual scoped GPU synchronization controls,
exact native images on Vulkan/DX12 and <=5% warmed whole-component median
regression versus BOTH Vulkan controls (20draws/16reheats/first4excluded).
Only then consider shared integration. No flag/branch spelling sweep on failure.
These gates do not prove ordinary browser startup, full-frame FPS or Metal.

```text
node tools/relief-workgroup-header-capture.mjs .air-agents/relief-regional-expand-20261107.airspc FRESH.airspc
```

No production activation or deployment. Full original goal remains active.

## Historical-Source Result: Compile Gate Rejected

Capturea9a27dfa8203e8270bc5898a9a88fd41de0648b37e68c709cab2767223f140c5;
Solar04c055d470aa074ebbf4e01d0aafff16e442ed68347da297f43d5d8b34025e6b.
Official Dawn0.6.2 D3D12/RTX3060Ti: reference26321.5003ms, candidate35159.2755ms.
First fixed20%-gain comparison FAILS; no after-control, GPU synchronization
matrix, native image/cost runs, activation or barrier/lane variant sweep.
Ambient/cache conditions do not establish a causal slowdown, but do not justify
acceptance either. Owned31328/12748 exit0/26.857s and47.021s, no cleanup errors;
same Node58e74bf0..., hard6GiB Jobs/120s/4GiB-free/256MiB-output guards. No
driver/counter/security/clock changes. The CPU model/Naga are not GPU visibility
or invalid-header dispatch acceptance. Logs/manifest/report are retained in
docs/evidence/relief-workgroup-header-20261107/.

IMPORTANT source correction: f811 is the retained PRE-Sky-call-fusion Solar,
not current published7955dc48.... These rejected timings apply only to the
exact tested source and must not be described as current public startup.
docs/current-specular-source-2026-11-07.md qualifies the refreshed baseline.
The candidate's failed temporary433MB input was hash-verified and removed;
the tool deterministically regenerates it from retained9a623739... inputs.
