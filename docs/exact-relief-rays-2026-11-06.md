# Exact Prepare Ray Inputs

## Actual Result

The original retained Earth217 now supplies exact GPU-computed f32 reflection
rays for a selected tile, rather than CPU reconstruction or half-float export.
Tile 5 is `(256,256,256,256)`, chosen from prior counter images because it has
the most root calls: 11,463. Both backends export 65,536 raw records, 384 bytes
each, containing 11,463 active rays. Repeats within each backend match exactly.

| Backend | Exact active ray/pixel SHA-256 | Raw record payload SHA-256 |
| --- | --- | --- |
| Vulkan | `c96870892fde8986852cf1be351f2a580495085ba36d2e8b866bef34406ec626` | `dd8ca82bc819bd3ef08b07a234a833e46402521486575b005ae70e7d3303011c` |
| DX12/DXC | `2bb70f552b725e816b4ce323bf2b9de3e794ded4ced3732a8c1f0d1cddce353b` | `0465511cd97043067508bef5a829d7ea0dbd8e034feafdfc582caa7fb316157b` |

Direction length ranges: Vulkan 0.9999995383..1.0000004696;
DX12 0.9999995439..1.0000004331. Cross-backend bit identity is NOT claimed.
Ray digests hash global pixel coordinates and the six original f32 words,
including signed zero; they do not hash JSON-reformatted vector values.

Original capture SHA:
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Actual captured Prepare WGSL SHA:
`8b1678a710abf8872bed17c81887a941a025733fe1a762a36404c89b8d3a119d`.
Observed ABI: flags at 0, applyReflection at 16, origin at 64, direction at 80.
These offsets are derived from actual source types, not presumed by the reader.

## Export Contract

`native/src/bin/specular-replay/ray_dump.rs` is opt-in diagnostic code, not a
game/render feature. `AIR_REPLAY_RAY_DUMP_DIR` requires an existing directory;
`AIR_REPLAY_RAY_TILE` is explicit. Mutation/omit/profile controls and nonzero
reheat reject. All output leaf paths are preflighted before GPU setup;
`create_new` refuses existing files. No shaders, bindings or original dispatch
are rewritten. Only an opt-in COPY_SRC bit is added to the existing records
buffer. Default mode has no allocation, extra submission or usage-bit change.

After the normal full checked output is read and reported, inputs are restored
again. A SEPARATE submission runs ONLY the exact captured Prepare pipeline for
the selected tile with its original dynamic offset and workgroups. It copies
the existing record buffer to a bounded staging buffer. This is reproduced
GPU Prepare, NOT an in-graph scratch snapshot, and is outside the checked
graph's timestamp interval. It cannot be used as a cost benchmark.

Independent source review confirms original217 Prepare reads no scratch values
except array length, and writes flags plus the complete base from initialized
locals and restored immutable G-buffer/uniform inputs. Thus active base rays
are reproduced by source reasoning. Untouched leaf fields may differ from
whole-graph preceding-tile scratch. Whole payload repeat identity establishes
repeatability, NOT equality to every original in-graph record byte.

Naga checks actual group2/binding0 storage-array element type/stride and named
f32/vec3f fields; an unused conforming struct cannot substitute for the binding.
Prepare dispatch Z must be 1. Native ray field offsets come from Naga layout.

AIRRAY01 framing: eight-byte magic, LE u32 JSON length, LE u32 raw payload
length, JSON metadata, then raw records. Metadata includes source/capture SHA,
tile, backend, repeat, ABI, payload SHA and explicit separate-submission phase.
Latest producer records checked-frame status and `qualityAccepted:false`;
`performanceAccepted:false` is always present. A failed browser comparison does
not prevent a diagnostic export. Interrupted writes can leave partial files;
the exact-extent/hash reader rejects them and no automatic overwrite/cleanup
occurs. A file's metadata is not independent GPU attestation or image acceptance.

## Reader And Reproduction

`tools/exact-relief-rays.mjs` independently matches the ORIGINAL capture SHA,
captured Prepare source SHA, tile and source-derived nested struct ABI. It
validates bounded framing, nonoverlapping aligned field ranges, exact payload
hash, finite flags/active vectors and nondegenerate directions. Returned JS
numbers exactly represent the source f32 values; the bit digest uses raw words.

```powershell
$env:AIR_REPLAY_REPEATS='2'
$env:AIR_REPLAY_REHEAT='0'
$env:AIR_REPLAY_RAY_DUMP_DIR='EXISTING_DIRECTORY'
$env:AIR_REPLAY_RAY_TILE='5'
specular-replay.exe ORIGINAL.airspc vulkan
node tools/exact-relief-rays.mjs FILE.airrays ORIGINAL.airspc
```

Unset both ray variables for default replay. Export filenames include capture
SHA/backend/repeat/tile. Raw records are diagnostic local artifacts, NOT game
assets. Final local folder `.air-agents/exact-rays-final-217-20261106/`;
logs `.exact-rays-final-{vulkan,dx12}-20261106.log`.
DX12 export predates the checked-output metadata amendment; its older v1 files
report `checkedOutputExact:null` in the reader, and use the paired log instead.

Final EXE SHA:
`264770a8286b80ee756e0513354f008d252549b2455772868ac59c85a20997fd`.
Final Vulkan export and default-OFF replay each produce two original native
hashes `6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`.
DXC export's two outputs retain native
`e3aa17e0e1fa408d1c9c83c4029717fd84acf4053c2cc248ca5570c43e21a340`.
All finite; original Vulkan460/DXC323 browser halfword differences remain;
all children exit1. Existing-export refusal was exercised before compiler/
adapter/GPU output. Native offline build +24 unit tests and five focused Node
tests pass. No current browser visual/FPS, hierarchy, runtime activation or
deployment acceptance follows from this diagnostic.
