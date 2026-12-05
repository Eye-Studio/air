#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

static UIWindowScene *groundScene;

@interface GroundSceneDelegate : UIResponder <UIWindowSceneDelegate>
@end

@implementation GroundSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session
    options:(UISceneConnectionOptions *)options {
    if ([scene isKindOfClass:[UIWindowScene class]]) {
        groundScene = (UIWindowScene *)scene;
        NSLog(@"Ground iOS: window scene connected");
    }
}
- (void)sceneDidDisconnect:(UIScene *)scene {
    if (groundScene == scene) groundScene = nil;
}
@end

// winit owns the view/window. Associate that same window with the UIKit scene.
void air_ios_attach_view(void *view_pointer) {
    UIView *view = (__bridge UIView *)view_pointer;
    UIWindow *window = view.window;
    if (!groundScene || !window) {
        NSLog(@"Ground iOS: missing window scene or winit window");
        abort();
    }
    window.windowScene = groundScene;
    window.frame = groundScene.coordinateSpace.bounds;
    [window makeKeyAndVisible];
}

extern int air_ios_main(const char *resource_root, void (*attach_view)(void *));

int main(int argc, char **argv) {
    @autoreleasepool {
        NSString *root = [[[NSBundle mainBundle] resourcePath]
            stringByAppendingPathComponent:@"air-runtime"];
        NSLog(@"Ground native startup: %@", root);
        return air_ios_main([root fileSystemRepresentation], air_ios_attach_view);
    }
}
