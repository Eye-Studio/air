# Single-Binding Vector ABI Audit

Independent audit of a materially different proposal: replace existing binding18
scalar storage with vec4 storage, not retry the failed extra-alias candidate.
NO shader edit, driver compilation, GPU job or runtime activation performed.

## Actual Host Contract

`rhi/webgpu-scene-buffers.js` allocates global relief capacity as
`(16 + 2160*1080 + 2*602*602 + 7 + 2*(40 + 1025*1025))*4`:
20635844bytes,5158961scalars. Prepared replacements retain previous.size.
`rhi/webgpu-pro-pipelines.js::sceneBindingEntries` binds that entire buffer
without an explicit shortened range. Scalar arrayLength therefore observes
capacity, not the current logical packet length.

A runtime vec4 array exposes only1289740vectors/5158960scalars: the final
original scalar becomes unreachable. Padding would change length-validation
semantics; deriving length from valid packet headers would substitute logical
extent for bound capacity. Neither is a source-only equivalent rewrite.
Descriptors/dimensions do not encode the original binding range unambiguously.
Signed indexing and canonical robust OOB semantics are additional obligations.

Native `native/src/gfx/global_relief.rs::allocate` instead initializes storage
from exact packet.words bytes. Do not infer its tail/alignment or arrayLength
from browser capacity. Both hosts require an explicit reviewed storage contract
before a shared shader representation change; no backend parity is claimed here.

## Regression And Next Boundary

New `tests/global-relief-transaction.test.mjs` case instantiates the actual CPU
RHI owner with a metadata device, observes allocated size and retained replacement
size, and proves the existing alias admission rejects the unaligned range.
Combined transaction/alias/Naga suite:10PASS. This is host ABI evidence, not GPU
output or performance. Source reconstruction still pins current Solar f3b7f6fa.

Current direct vec4 substitution REJECTED before expensive compilation. Do not
round capacity silently or restart the failed9-storage alias experiment.
A future representation needs an explicit scalar-count/tail ownership contract
(for example a versioned count-prefixed packed storage, not implemented), exact
host/native binding and rebase adapters, malformed/OOB/tail tests, and actual
compiler/output/cost gates. Do not create a new ABI merely to pass a benchmark.
