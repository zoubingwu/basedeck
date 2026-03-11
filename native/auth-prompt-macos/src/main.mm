#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>

namespace {

constexpr int kExitSuccess = 0;
constexpr int kExitAuthCancelled = 2;
constexpr int kExitUnavailable = 3;
constexpr int kExitInternal = 4;

int MapAuthExitCode(NSError* error) {
  if (!error || ![error.domain isEqualToString:LAErrorDomain]) {
    return kExitInternal;
  }

  switch (error.code) {
    case LAErrorUserCancel:
    case LAErrorSystemCancel:
    case LAErrorAppCancel:
    case LAErrorUserFallback:
    case LAErrorAuthenticationFailed:
      return kExitAuthCancelled;
    case LAErrorBiometryNotAvailable:
    case LAErrorBiometryNotEnrolled:
    case LAErrorBiometryLockout:
    case LAErrorPasscodeNotSet:
    case LAErrorNotInteractive:
      return kExitUnavailable;
    default:
      return kExitInternal;
  }
}

NSString* ReadPromptReason(int argc, const char* argv[]) {
  if (argc < 2 || !argv[1]) {
    return @"Authenticate to continue";
  }

  NSString* reason = [NSString stringWithUTF8String:argv[1]];
  if (!reason || reason.length == 0) {
    return @"Authenticate to continue";
  }

  return reason;
}

void SyncProcessName() {
  [[NSProcessInfo processInfo] setProcessName:@"BaseDeck"];
}

void PrintError(NSString* message) {
  if (!message || message.length == 0) {
    return;
  }

  fprintf(stderr, "%s\n", [message UTF8String]);
}

}  // namespace

int main(int argc, const char* argv[]) {
  @autoreleasepool {
    SyncProcessName();
    NSString* reason = ReadPromptReason(argc, argv);

    LAContext* context = [[LAContext alloc] init];
    context.touchIDAuthenticationAllowableReuseDuration = 0;
    context.localizedReason = reason;

    NSError* evaluate_error = nil;
    if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthentication
                              error:&evaluate_error]) {
      PrintError(
          [evaluate_error localizedDescription] ?: @"authentication unavailable");
      return MapAuthExitCode(evaluate_error);
    }

    __block BOOL auth_success = NO;
    __block NSError* auth_error = nil;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    [context evaluatePolicy:LAPolicyDeviceOwnerAuthentication
            localizedReason:reason
                      reply:^(BOOL success, NSError* error) {
                        auth_success = success;
                        auth_error = error;
                        dispatch_semaphore_signal(sem);
                      }];
    dispatch_semaphore_wait(sem, DISPATCH_TIME_FOREVER);

    if (!auth_success) {
      PrintError([auth_error localizedDescription] ?: @"authentication cancelled");
      return MapAuthExitCode(auth_error);
    }
  }

  return kExitSuccess;
}
