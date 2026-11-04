#import <Foundation/Foundation.h>
#include "air_native.h"

int main(int argc, char *argv[]) {
    @autoreleasepool {
        NSString *root = [[[NSBundle mainBundle] bundlePath]
            stringByAppendingPathComponent:@"air-runtime"];
        return air_ios_main([root UTF8String]);
    }
}
