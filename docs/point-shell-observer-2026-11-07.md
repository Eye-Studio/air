# Observed Terrain Shell Limits

## Actual Hardware Result

One hidden owned Dawn0.6.2 D3D12/RTX3060Ti job completed: child25412, exit0,
0.7907471s wall, empty validation/stderr/cleanup errors. Observed tiny pipeline
creation29.1033ms is NOT full Solar compilation time or a cold-cache comparison.
Existing hard6GiB Job,120s wall,4GiB-free floor and256MiB output guard remained;
no driver, clock, counter-policy, security or application-window changes.

| Retained Root | Shell Near | Shell Far / Clipped Exit | Clipped Entry |
| --- | ---: | ---: | ---: |
| 236,256 | -12752740 | 1770.6461181640625 | .009999999776482582 |
| 559,453 | -12752748 | 1769.1612548828125 | .009999999776482582 |

The incoming maxT is f32(1e12), but the observed shell ends around1770m.
Canonical root source uses that clipping before traversal. A repeated dispatch
returned identical words. Changing the supplied source maximum height by16m
changed both limits; omitted dispatch retained all poison words. Extra two
output records stayed poisoned in every executed dispatch.

These are actual STANDALONE same-function/frame observations. They do not prove
identical numeric evaluation when the function is inlined into Solar, on Vulkan
or on another compiler/device. Do not treat one observed far endpoint as a
portable outward upper bound.

## Source And Data

`tools/point-shell-observer-stage.mjs` builds the small QA module through the
existing shared selector. Every surviving helper, including
`intersectGravityBodyShellRange`, is byte-identical to CURRENT Solar7955.
No terrain function or1024-step loop survives. Original group0:0 uniforms stay;
group3 adds two32B queries, vec4 results and16B maximum-height input. No ordinary
renderer/native graph registration or new production pass was made.

`tools/point-shell-observer-dawn.mjs` reads only selected496B scene uniforms and
the64B relief header from the pinned current capture. Scene SHA7285741b... was
independently equal in currentbedb and historical argument-sourceb223 captures.
Exact query words come from the existing verified176B GPU argument export.
Source max height6258.6552734375 is preserved; radius addition and clipping use
the original WGSL helpers. Outputs preserve raw bits rather than decimal reloads.

Raw stage/scene/queries/header/readbacks, report, stdout/stderr, cleanup and
owned-job receipt are losslessly packed with SHA/length manifest in
`docs/evidence/point-shell-observer-20261107/`. No screenshot or game FPS claim.
Cleanup attempts each resource independently and retains failures with the
original error; this success is not failure-injection coverage of the host.

## Conditional Point Coverage

The existing rounded-tree cover was evaluated over each OBSERVED clipped range.
Root236 remains unresolved (64leaves/127evaluations). Root559 is entirely west
under the stated tree (2leaves/3evaluations), coordinate hull
[-0.2943725883960724,-0.011230467818677425]. This extends the earlier accepted-
prefix observation, but remains conditional: arbitrary reassociation and the
inlined root interval are not certified. Regional/parent terrain is not excluded.
No support cap, root algorithm, quality setting or budget changed.

Next establish whole-root arithmetic bounds, including clipping under the actual
consumer, before a shader candidate. A numerical proof, compiler acceptance,
image/root equivalence and complete component cost are independent gates.
Do not infer time saved from removed steps or this29ms diagnostic compile.

## Verification

Focused12checks PASS: stage closure/layout/Naga, actual retained readbacks and
negative controls, source/frame/query hashes, owned-job limits and conditional
interval coverage. The full original goal remains ACTIVE; no new deployment.
Expanded current-source/cache/bank/arithmetic regression run:112PASS/0skip/0fail.

```text
node --test --test-concurrency=2 tests/point-shell-observer-stage.test.mjs tests/point-shell-observer-evidence.test.mjs tests/point-meridian-tree-envelope.test.mjs
```

Reproduction must use the existing AirOwnedProfilerJob guard extracted from
`native/tools/profile-dawn-sky.ps1`, exact Node58e74bf0... and currentbedb capture,
fresh output and the official local webgpu0.6.2 index.js. Invoke the host with
capture/index.js/NEW_OUTPUT. Do not replace the owned guard with an unbounded
terminal process. All jobs from this observation are terminal.
