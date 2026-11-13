# Repeated Zero Upload Control

Fixed ABBAAB sequence skip/upload/upload/skip/skip/upload:128submits per cohort,
first8warm/120measured. Both roles copy the same525056zero-valued bytes on GPU;
upload role additionally queue.writeBuffer's that prefix before every submit.
One1msheartbeat observes host delivery during queue completion. There are no
engine shaders, per-frame CPU fill, scene allocation or gameplay lifecycle.

768submits completed with no GPU errors. Six actual buffer readbacks are wholly
zero. Upload role submits201621504bytes in total; skip role submits none.
Measured maximum wait per cohort, milliseconds:0.8726,1.6349,1.7968,0.8721,
1.7041,2.6653. The150-200ms actual-scene tails did not reproduce. This does NOT
exclude interactions with heavy render work, allocation/GC, driver scheduling
or the host benchmark. It does not prove the deployed upload fix's FPS gain.

The deployed suppression remains justified by removed unnecessary work and exact
GPU bytes, not by this queue-tail hypothesis. No quality/safety thresholds change.
Archive `docs/evidence/character-upload-queue-20261113/capture.zip` retains full
rows, six raw buffers and executed source/observer. Replay authenticates the
schedule, upload accounting and data equality. Do not rerun unchanged. Return
to real-frame attribution/performance, rather than another tiny control sweep.
