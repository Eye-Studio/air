# Specular Queries With The Full Astronaut

Default-OFF research validation; no product shader, application setting or
public deployment changed. This closes the positive-occlusion/local-character
correctness gap left by [portable flags](rocket-specular-portable-flags-2026-11-11.md).
It does NOT close the browser Rocket/Earth3FPS report.

## Actual Workload

`tools/specular-character-shadow-gpu.mjs` generates canonical Local and cached
Query+Local WGSL from the same isolated renderer checkout, `946b5a826`. Actual
module bytes are saved before compilation. Production resource descriptors are
read from that checkout, including the reduced dry scene layout. The enabled
device limit remains eight storage buffers, with no escalation.

`loadCharacterVisibilityPose` uses the real FBX importer, animation, skinning and
shared full-mesh BVH. The suit has94800triangles/189599nodes and a12134368B
packet, not capsules, a cylinder or the legacy ray subset. Two actual poses at
0/.4s have different packet hashes. The recorded packets regenerate from the
tracked asset and importer in the CPU regression test; no second model download.

The input packer derives every384B continuation field offset from the actual
manifest. It authors a32x32 ground receiver grid beneath the model, not primary
visibility or a full rendered scene. Ten light/method states run for each pose,
plus three character-disabled controls:23states. Output compares the complete
canonical and candidate record buffers, not only display pixels. Only leaf.color
may change from the input seed; all other bytes are independently checked.

Every cached flag starts as0x7fc00000. Active lanes must become exactly0/1;
inactive lanes retain that exact poison word. This demonstrates actual producer
ownership and final shader consumption, not a claim about dead machine loads.

## GPU Result

RTX3060Ti/D3D12 owner24476 terminal0/no deadline,6.1558403s. All23complete record
buffers match exactly. No GPU errors; all23owned resources destroyed. This run
measures correctness only, NOT frame time, shader cold-cache cost or FPS.

- Pose0 hard8/headlamp25 writes866blocked and45214visible flags.
- Pose0 analytic3/headlamp25 writes6196blocked and39884visible flags.
- Removing the character leaves zero blocked flags and changes527/984/737
  actual receiver colors in hard8, analytic3 and analytic2.75 controls.
- Updating the real pose changes57consumed receiver colors in the hard8 state.
- Idle writes no flags: all46080poison lanes remain untouched, while canonical
  and candidate output still agree.

The small PNGs are fixed-tone-mapped receiver radiance plots, not production
screenshots or replacement shadow artwork. Their bytes are verified against the
float readback. Canonical analytic line mode still uses its existing five
character visibility probes; this test does not improve that approximation or
claim closed-form integration over the complete emitter silhouette.

## Evidence And Limits

`docs/evidence/specular-character-shadow-20261111/capture.json.gz` retains raw
records, flags, uniforms, actual shader modules, result, owner and source data.
845610B, SHA256 `c69f0ab9b365001796b679753a403585f10ea11bbb9418840a009466aa742b6b`.
Renderer source hashes were recorded before GPU work; runner-source snapshots
were archived after the run without intervening edits, not independently
authenticated in-run. The regenerated FBX packet hashes provide a separate
asset/pose check. No claim of an independent F64 ray oracle is made here.

`validateSpecularCharacterShadowCapture` recomputes lane counts, dead-field
ownership, actual control differences and pose changes from raw files. Tests
reject forged counts, zeroed flags, stale pose tags, altered limits and missing
states. New focused tests12PASS/0skip/0fail, including regeneration of both real
packets and every plotted pixel. Broader focused suite67PASS/0skip/0fail;
compressed logs and hashes are in `checks.json`. No frontend/native build or
production deployment follows.
After archival, the input helper gained an explicit1..128 dimension bound before
allocation. A separate replay test verifies the current bounded packer still
reproduces captured32x32 records and lights exactly; no unchanged GPU rerun.

Still OPEN: full-RHI character-present image/performance, ordinary browser host
attribution, native/backend acceptance, real scene/material/animation lifecycle,
and the original project's complete acceptance gates. Do not repeat this
unchanged GPU run or substitute its6s duration for a real frame benchmark.
