# Arrow Orbit Frame Ordering

The clean release app previously placed the follow camera, audio listener and
autofocus ray using the old arrow angles, then refreshed only the rendered
direction. This gives a frame-dependent mismatch between orbit position and
view direction. Integrate the unchanged arrow/FOV block before placement,
clamp pitch before deriving the view, remove the late direction-only refresh.

No input sign, acceleration, damping, speed, collision query, shader, resource
or pass change. Mouse input and free-flight integration remain unchanged.
The complete rotAccel-through-framePacket block is byte-identical (ignoring
CRLF) to the previously independently reviewed coordinator implementation.
Prior native integration/reference checks belong to that coordinator tree;
this source checkpoint does not establish native/browser runtime parity.

tests/orbit-camera-frame.test.mjs executes the production block in a VM for600
frames with144/60/30Hz,50ms and zero dt, direction reversal, release, handheld
offsets and pitch limits. Every orbit position must agree with current-frame
forward at1e-10 tolerance. First-person remains at player position; free mode
retains its own position/basis and does not integrate orbit yaw. The old
fdf36c01 source fails the integration-before-placement ordering precondition.

Full1071tests/1070PASS/0FAIL/1SKIP passed after the first-person/free assertions.
Web build passed against the same application source. Source/VM evidence is
NOT live visual smoothness, a frame-time
benchmark or obstacle-transition acceptance. Browser Use unavailable in this
session; no browser safety bypass. Feature-branch push is not a site deployment.
