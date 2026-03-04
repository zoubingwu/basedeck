#include <node_api.h>

#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>

#include <string>
#include <vector>

namespace {

constexpr const char* kCodeAuthCancelled = "SECRET_AUTH_CANCELLED";
constexpr const char* kCodeNotFound = "SECRET_NOT_FOUND";
constexpr const char* kCodeUnavailable = "SECRET_STORE_UNAVAILABLE";
constexpr const char* kCodeInternal = "SECRET_STORE_INTERNAL";

bool ReadUtf8(napi_env env, napi_value value, std::string& out) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return false;
  }

  std::vector<char> buffer(length + 1);
  if (
      napi_get_value_string_utf8(
          env,
          value,
          buffer.data(),
          buffer.size(),
          &length) != napi_ok) {
    return false;
  }

  out.assign(buffer.data(), length);
  return true;
}

napi_value BuildError(napi_env env, const char* code, const std::string& message) {
  napi_value code_value;
  napi_value message_value;
  napi_value error_value;

  napi_create_string_utf8(env, code, NAPI_AUTO_LENGTH, &code_value);
  napi_create_string_utf8(
      env,
      message.c_str(),
      message.size(),
      &message_value);
  napi_create_error(env, code_value, message_value, &error_value);
  return error_value;
}

void ThrowError(napi_env env, const char* code, const std::string& message) {
  napi_throw(env, BuildError(env, code, message));
}

const char* MapStatusCode(OSStatus status) {
  switch (status) {
    case errSecItemNotFound:
      return kCodeNotFound;
    case errSecUserCanceled:
    case errSecAuthFailed:
    case errSecInteractionNotAllowed:
      return kCodeAuthCancelled;
    case errSecNotAvailable:
    case errSecNoSuchKeychain:
    case errSecInvalidKeychain:
      return kCodeUnavailable;
    default:
      return kCodeInternal;
  }
}

void ThrowKeychainStatus(napi_env env, OSStatus status, const char* action) {
  NSString* status_message =
      CFBridgingRelease(SecCopyErrorMessageString(status, nullptr));
  if (!status_message) {
    status_message = @"unknown keychain error";
  }

  NSString* final_message = [NSString
      stringWithFormat:@"%s failed (%d): %@",
                       action,
                       static_cast<int>(status),
                       status_message];
  ThrowError(
      env,
      MapStatusCode(status),
      std::string([final_message UTF8String]));
}

const char* MapLAErrorCode(NSError* error) {
  if (!error || ![error.domain isEqualToString:LAErrorDomain]) {
    return kCodeInternal;
  }

  switch (error.code) {
    case LAErrorUserCancel:
    case LAErrorSystemCancel:
    case LAErrorAppCancel:
    case LAErrorUserFallback:
    case LAErrorAuthenticationFailed:
      return kCodeAuthCancelled;
    case LAErrorBiometryNotAvailable:
    case LAErrorBiometryNotEnrolled:
    case LAErrorBiometryLockout:
    case LAErrorPasscodeNotSet:
    case LAErrorNotInteractive:
      return kCodeUnavailable;
    default:
      return kCodeInternal;
  }
}

bool ReadNapiArgs(
    napi_env env,
    napi_callback_info info,
    size_t expected_count,
    napi_value* argv) {
  size_t argc = expected_count;
  if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok) {
    ThrowError(env, kCodeInternal, "failed to read callback info");
    return false;
  }

  if (argc != expected_count) {
    ThrowError(env, kCodeInternal, "invalid argument count");
    return false;
  }

  return true;
}

napi_value SetSecret(napi_env env, napi_callback_info info) {
  napi_value argv[3];
  if (!ReadNapiArgs(env, info, 3, argv)) {
    return nullptr;
  }

  std::string service_utf8;
  std::string account_utf8;
  std::string value_utf8;
  if (!ReadUtf8(env, argv[0], service_utf8) ||
      !ReadUtf8(env, argv[1], account_utf8) ||
      !ReadUtf8(env, argv[2], value_utf8)) {
    ThrowError(env, kCodeInternal, "all arguments must be utf8 strings");
    return nullptr;
  }

  @autoreleasepool {
    NSString* service =
        [NSString stringWithUTF8String:service_utf8.c_str()];
    NSString* account =
        [NSString stringWithUTF8String:account_utf8.c_str()];
    NSData* value = [NSData dataWithBytes:value_utf8.data()
                                   length:value_utf8.size()];

    NSDictionary* identity_query = @{
      (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService : service,
      (__bridge id)kSecAttrAccount : account,
    };
    SecItemDelete((__bridge CFDictionaryRef)identity_query);

    NSDictionary* add_query = @{
      (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService : service,
      (__bridge id)kSecAttrAccount : account,
      (__bridge id)kSecValueData : value,
    };
    OSStatus status = SecItemAdd((__bridge CFDictionaryRef)add_query, nullptr);

    if (status != errSecSuccess) {
      ThrowKeychainStatus(env, status, "set secret");
      return nullptr;
    }
  }

  napi_value undefined_value;
  napi_get_undefined(env, &undefined_value);
  return undefined_value;
}

napi_value GetSecret(napi_env env, napi_callback_info info) {
  napi_value argv[3];
  if (!ReadNapiArgs(env, info, 3, argv)) {
    return nullptr;
  }

  std::string service_utf8;
  std::string account_utf8;
  std::string reason_utf8;
  if (!ReadUtf8(env, argv[0], service_utf8) ||
      !ReadUtf8(env, argv[1], account_utf8) ||
      !ReadUtf8(env, argv[2], reason_utf8)) {
    ThrowError(env, kCodeInternal, "all arguments must be utf8 strings");
    return nullptr;
  }

  @autoreleasepool {
    NSString* service =
        [NSString stringWithUTF8String:service_utf8.c_str()];
    NSString* account =
        [NSString stringWithUTF8String:account_utf8.c_str()];
    NSString* prompt_reason =
        [NSString stringWithUTF8String:reason_utf8.c_str()];
    if (!prompt_reason || prompt_reason.length == 0) {
      prompt_reason = @"access saved secret";
    }

    LAContext* context = [[LAContext alloc] init];
    context.touchIDAuthenticationAllowableReuseDuration = 0;
    context.localizedReason = prompt_reason;

    NSError* evaluate_error = nil;
    if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthentication
                              error:&evaluate_error]) {
      NSString* message =
          [evaluate_error localizedDescription] ?: @"authentication unavailable";
      ThrowError(
          env,
          MapLAErrorCode(evaluate_error),
          std::string([message UTF8String]));
      return nullptr;
    }

    __block BOOL auth_success = NO;
    __block NSError* auth_error = nil;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    [context evaluatePolicy:LAPolicyDeviceOwnerAuthentication
            localizedReason:prompt_reason
                      reply:^(BOOL success, NSError* error) {
                        auth_success = success;
                        auth_error = error;
                        dispatch_semaphore_signal(sem);
                      }];
    dispatch_semaphore_wait(sem, DISPATCH_TIME_FOREVER);

    if (!auth_success) {
      NSString* message =
          [auth_error localizedDescription] ?: @"authentication cancelled";
      ThrowError(
          env,
          MapLAErrorCode(auth_error),
          std::string([message UTF8String]));
      return nullptr;
    }

    NSDictionary* query = @{
      (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService : service,
      (__bridge id)kSecAttrAccount : account,
      (__bridge id)kSecReturnData : @YES,
      (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne,
    };

    CFTypeRef result = nullptr;
    OSStatus status =
        SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
    if (status != errSecSuccess) {
      ThrowKeychainStatus(env, status, "get secret");
      return nullptr;
    }

    NSData* secret_data = CFBridgingRelease(result);
    NSString* secret =
        [[NSString alloc] initWithData:secret_data encoding:NSUTF8StringEncoding];
    if (!secret) {
      ThrowError(
          env,
          kCodeInternal,
          "keychain secret is not valid UTF-8");
      return nullptr;
    }

    napi_value output;
    napi_create_string_utf8(
        env,
        [secret UTF8String],
        NAPI_AUTO_LENGTH,
        &output);
    return output;
  }
}

napi_value DeleteSecret(napi_env env, napi_callback_info info) {
  napi_value argv[2];
  if (!ReadNapiArgs(env, info, 2, argv)) {
    return nullptr;
  }

  std::string service_utf8;
  std::string account_utf8;
  if (!ReadUtf8(env, argv[0], service_utf8) ||
      !ReadUtf8(env, argv[1], account_utf8)) {
    ThrowError(env, kCodeInternal, "all arguments must be utf8 strings");
    return nullptr;
  }

  @autoreleasepool {
    NSString* service =
        [NSString stringWithUTF8String:service_utf8.c_str()];
    NSString* account =
        [NSString stringWithUTF8String:account_utf8.c_str()];

    NSDictionary* query = @{
      (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService : service,
      (__bridge id)kSecAttrAccount : account,
    };

    OSStatus status = SecItemDelete((__bridge CFDictionaryRef)query);
    if (status != errSecSuccess && status != errSecItemNotFound) {
      ThrowKeychainStatus(env, status, "delete secret");
      return nullptr;
    }
  }

  napi_value undefined_value;
  napi_get_undefined(env, &undefined_value);
  return undefined_value;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
    {"setSecret", nullptr, SetSecret, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"getSecret", nullptr, GetSecret, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"deleteSecret", nullptr, DeleteSecret, nullptr, nullptr, nullptr, napi_default, nullptr},
  };

  napi_define_properties(
      env,
      exports,
      sizeof(descriptors) / sizeof(descriptors[0]),
      descriptors);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
