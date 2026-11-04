#ifndef AIR_NATIVE_IOS_H
#define AIR_NATIVE_IOS_H

// Main-thread entry before UIKit startup. The UTF-8 bundle path stays borrowed
// only until Rust copies it; no Objective-C objects cross this boundary.
int air_ios_main(const char *resource_root);

#endif
