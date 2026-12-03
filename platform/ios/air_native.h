#ifndef AIR_NATIVE_IOS_H
#define AIR_NATIVE_IOS_H

// Main-thread entry before UIKit startup. resource_root is the signed bundle's
// air-runtime directory; attach_view receives the winit UIView before GPU init.
// Pointers stay borrowed only until Rust copies / stores them; no ObjC objects
// cross this boundary.
int air_ios_main(const char *resource_root, void (*attach_view)(void *));

#endif
