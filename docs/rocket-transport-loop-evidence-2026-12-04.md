# Rocket specular/direct transport loop — compiler QA (2026-12-04)

QA evidence only. **Not shipped**; no `website/docs` update until a release gate
promotes the builder change. QA ran in-memory on a headless progressive pair-bootstrap
host, not ordinary browser cache/FPS or native parity.

## Archives (coordinator machine, not in repo)

| Arm | Artifact set |
| --- | --- |
| Control (split heavy `directMain` / `specularMain`) | `rocket-specular-loop-hdr-run5-control` |
| Combined-loop modules | `rocket-specular-loop-hdr-run6-combined` |

Pinned checkout: file hashes recorded in `source-provenance.json`.
Scene: authored Rocket pad preset (`input-settings.json`, `fixture.json`);
512×320 HDR line-on; relief `point-pair-v3-v4`; `primaryWater:false`,
`lineLighting:true`. **Host:** one D3D12 session on RTX 3060 Ti (run card;
archive JSON has no adapter string).

## Fidelity (control vs combined)

| Check | Result |
| --- | --- |
| HDR `sha256` | `3e99c537c0b70e930991edcee8691a63d6df2b1c104a78b049fd84cf0dc62761` both arms (1 310 720 B) |
| `fixture.json` | Byte-identical |
| `rocket-line-summary.json` errors/diagnostics | `[]` both |
| Module delta | Control saves `module-2ed0bde53b501c17-83770.wgsl`, `module-8a37de050cf6020e-81792.wgsl`. Combined saves `module-ec87e81bf97effc1-83864.wgsl`, `module-d4cd86f202580387-81886.wgsl`. Other 20 saved WGSL paths match. |

`rocket-line-summary.json` `hashes` pairs prefix the stage module content hashes
(e.g. combined adds `2ed0bde5…`/`ec87e81b…` alongside the shared `8a37de05…` row).

## WebGPU compile timeline (`compilation-timeline.json`)

Scope string: QA API wall intervals; not driver CPU, cold-cache, or FPS proof.

| Metric | run5 control | run6 combined |
| --- | --- | --- |
| Timeline events / resolved ends | 130 / 65 | 130 / 65 |
| Failed / rejected ends | 0 | 0 |
| `sourcesSaved` WGSL artifacts | 22 | 22 |
| Sum of `durationMs` on `phase:"end"` events | ~315.5 s | ~158.8 s |
| `pair-bootstrap.json` `fullyReadyMs` | 319 808 | 163 074 |
| `firstCoreReadyMs` | 153 435 | 79 739 |

Heavy `createComputePipelineAsync` walls (`evidence.stageModuleMap`, `directMain` /
`specularMain`):

| Module (prefix) | Control ms | Combined ms |
| --- | --- | --- |
| `directMain` (`2ed0bde5` vs `ec87e81b`) | 106 113 | 29 466 |
| `specularMain` (`8a37de05` vs `d4cd86f2`) | 114 939 | 30 442 |

Pass-prep walls (`rocket-line-summary.json` `preparationMs`): `directLighting`
106 141 → 29 497; `specularLighting` 114 970 → 30 471; `specularSolarLighting`
~45.2 s → ~46.2 s (unchanged band).

Durable captures: `compilation-source-module-*.wgsl` per saved hash; full timeline
also in `compilation-timeline.ndjson`.

## Naga / assembly

All 22 saved modules per arm reached resolved WebGPU compilation on D3D12
(65/65 timeline ends). Separately, the coordinator ran the existing native
`wgsl-validate` against the two changed modules (`ec87e81b` and `d4cd86f2`):
both passed Naga. This did not create or dispatch native GPU pipelines.

## Rejected / out of scope

- **Prior global all-pass candidate:** not adopted; this A/B is only split vs
  paired combined `directMain`/`specularMain` modules with matched HDR.
- **Vulkan repeat:** `rocket-specular-loop-hdr-run7-vulkan-combined` retained an empty
  `compilation-timeline.ndjson`; Dawn Vulkan loader **Error 87 pre-adapter** (host
  loader), not a shader compile failure on the D3D12 evidence above.
- **Not claimed:** ordinary menu FPS, cold shader cache, multi-GPU, Metal/native, or
  production pipeline-cache shipping.

## Implementation pointer (main tree, verify before ship)

The QA host intercepted shader-module creation by exact source SHA-256, checked
the canonical `lineLightIrradiance` body, and replaced it with the loop from
`caf0e4dcc` in just two modules. There was no combined-loop engine toggle.
Integrate through the Direct and Specular builders and validate the resulting
pipeline selection before any release.
