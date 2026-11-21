# Earth Expand Pair GPU Gate (portable harness)

Status: CPU prepare PASS via explicit CLI provenance; GPU/visual/frame-time
OPEN (GPU not executed here). Candidate remains OFF. Mechanism under test only:
`earthExpandPairCoarse` on dry `point-pair-v3-v4` `specular-expand.wgsl`.
Nearest-body cutoff stays rejected. No non-Windows GPU claim.

## Findings

1. Harness no longer embeds user checkout paths. Required flags:
   `--reference-root`, `--archive`, and for GPU `--dawn` (absolute
   `webgpu/index.js`). Optional `--out`, `--backend` (fail-closed; only
   `d3d12` authenticated).
2. Fixture archive SHA256
   `df5c03b8abc4d8947e8fc567b09eac59963992b00604de23995bbb7c7cbf8e3a`
   (21514650B) plus role packets `frame`/`records`/`field-v3`/`field-v4` still
   authenticated. Expand OFF/ON pins unchanged:
   OFF `6394685563bbdea40d1d16f40dc7a330a8650c99e45a0ab3fd497d689267ae22`,
   ON `adcb7e3b9b7e4d174039ab82e60a81fe4faf531a204eb7bfb11f224a78ec14ca`.
3. Reachable reference revision
   `725e25ab8b7838c934e40f27511f6362f4c8b36d`
   (`origin/codex/packed-light-shadow-release`). Archive, two direct helpers and
   Dawn-owner blobs equal `e85b78ecdf68146a2b21afe73c61676314dd694c` (no pin
   weakening). Helpers authenticated from exact git blobs at that revision;
   transitive imports pinned:
   `engine/terrain/relief-source-capability.mjs`
   `8d31839d7438a5d71e7f81e7d3109f0f2830483b98f034fa8283a21c7565a5f6`,
   `tools/dawn-runtime-owner.mjs`
   `3fa4c7eb52bafc3b173153a5fdd37dc0c6be023aedf54e13413706723685054c`.
   Direct helper pins unchanged (fixture/probe/fflate).
4. Dawn addon: only `win32/x64` `dist/win32-x64/dawn.node` SHA256
   `75fff5db8a7541ad7a2d22c468e6f8bc3614b87c3b649c8ce712f7f5148ef338`.
   linux/darwin/arm and non-`d3d12` backends fail closed.
5. Prior authorized D3D12 pair run was shell/GPU refused; this worker did not
   execute GPU, retry, install, deploy, or change shaders/permissions.

## Verified checkout (CPU QA)

```text
git -c core.autocrlf=false fetch origin 725e25ab8b7838c934e40f27511f6362f4c8b36d
git -c core.autocrlf=false worktree add D:/AirExpandReference725 725e25ab8b7838c934e40f27511f6362f4c8b36d
git -C D:/AirExpandReference725 rev-parse HEAD
# expect 725e25ab8b7838c934e40f27511f6362f4c8b36d
# Place existing three@0.160.1 (lock resolved
# https://registry.npmjs.org/three/-/three-0.160.1.tgz
# integrity sha512-Bgl2wPJypDOZ1stAxwfWAcJ0WQf7QzlptsxkjYiURPz+n5k4RBDLsq+6f9Y75TYxn6aHLcWz+JNmwTOXWrQTBQ==)
# so node_modules/three/examples/jsm/libs/fflate.module.js SHA256
# 5686c3d02432a47d8e31f16cabc2d725bbf4531a3abb37cc6fd00142256e3730
# No npm install required when reusing that package tree.
```

## Portable commands

```text
node tools/earth-expand-pair-gpu.mjs cpu --reference-root <abs-verified-checkout> --archive <abs-point-pair-v3-fast-path-gpu-20261116.zip> --out <abs-out>

node tools/earth-expand-pair-gpu.mjs gpu --reference-root <abs-verified-checkout> --archive <abs-zip> --dawn <abs-webgpu/index.js> --out <abs-out>

set EARTH_EXPAND_PAIR_REFERENCE_ROOT=<abs-verified-checkout>
set EARTH_EXPAND_PAIR_ARCHIVE=<abs-zip>
set EARTH_EXPAND_PAIR_DAWN=<abs-webgpu/index.js>
node --test tests/earth-expand-pair-gpu-contract.test.mjs
```

Dependencies (import via authenticated revision materialization under a temp
import root; fflate still read from `--reference-root`):
`tools/helpers/point-statistics-memo-pair-fixture.mjs`,
`tools/helpers/terrain-storage-probe-gpu.mjs`,
transitive `engine/terrain/relief-source-capability.mjs` +
`tools/dawn-runtime-owner.mjs`,
`node_modules/three/examples/jsm/libs/fflate.module.js`, plus authenticated
archive zip and optional Dawn package entry.

## Passed Checks

- Source: Expand OFF/ON identity + negatives (contract + coarse tests).
- Input: archive/role SHA pins; records rebuild exact via reference fixture.
- Harness: portable CLI + fail-closed Dawn/backend; revision/transitive pins.

## Unresolved Runtime Gates

- GPU bit-exact finite field/ray outputs vs flag-off (incl boundary/missing
  fallback and shortened-ray control) on one bounded headless D3D12 pair run.
- Expand image / browser frame-time; native parity; startup; Lighting/Solar
  regression from Expand-only admission.
- Assembly/Naga success is not those gates.
