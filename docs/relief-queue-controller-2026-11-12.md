# GPU Queue Controller Component

OFF `relief-queue-controller.mjs` compiles and executes on RTX3060Ti/D3D12.
One invocation consumes complete interval results and serially writes the next
queue, reserving per-ray query budgets before enqueue. No atomics or parallel
mutation claim. Controller fixture only: not full adaptive traversal or FPS.

Case/work stride96B. Metadata uses previously unused components: ro.w ray index
bits, time.z depth bits, time.w epoch bits. Ray state16B stores reserved queries,
cleared leaves, sticky UNKNOWN, epoch. Control32B stores count/epoch/fault/reserved
then indirect vec4u; dispatchXYZ starts at byte16. Policy32B holds epoch/query
budget/depth/raycount plus positive minSpan. Input/output queue/control buffers
must be physically distinct; bind layouts belong to QA, not production RHI.

Positive complete bound increments cleared leaves. Otherwise a valid F32 midpoint
partitions the closed interval. Insufficient capacity/query budget, stale epoch,
bad state or unsplittable/depth/minSpan interval sets sticky UNKNOWN. Invalid ray
index or global control count marks all rays UNKNOWN and global fault. Partial
enqueue may leave valid work pending, but UNKNOWN cannot be cleared by later work.

Actual six GPU fixtures pass: normal(clear+two children), capacity(only one child,
UNKNOWN), stale global epoch, incomplete work, query budget exhaustion and input
count beyond bound arrays. No compiler/device validation errors. Archive
evidence/relief-queue-controller-20261112.json.gz2570B,
SHA256d26c7c05d4a1cc1ad95ff86b0bc9ddec954e95d3a3e2c628ecdf059747bf33dc.
Artifact test pins shader bytes and validates raw controls/state/split endpoints.

NEXT full ping-pong integration: initialize exactly one admitted root interval
per ray with query count1, epoch-matching state; guard every field stage by
active GPU count (capacity/arrayLength alone is NOT enough). Use indirect XYZ
at byte16 after a separate controller pass. Final completion must reject any
global fault, sticky UNKNOWN or still-pending queue when round budget ends.
Cleared-leaf count alone is not ray completion. Pin buffers until the real fence.
No dynamic renderer registration, full273ray traversal, repeated epoch/view
lifecycle, zero-capacity/adversarial API validation or performance acceptance yet.

Independent Popper review: work96B does not carry ray/segment/epoch provenance;
case epochs alone cannot reject stale positive work. Integration MUST guarantee
reset->evaluation->controller ordering on exact matching views or add protected
work identity. Add stale-work, invalid-ray, empty-queue and pending-not-clear
controls before whole-traversal acceptance. Global fault invalidates the whole
generation even if later rows enqueue. Future harness cleanup now uses outer
finally; that host-only change was not part of the archived GPU execution.
