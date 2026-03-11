#include <node_api.h>

#import <Foundation/Foundation.h>
#import <Security/Security.h>

#include <string>
#include <vector>

#if defined(__clang__)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
#endif

namespace {

constexpr const char* kCodeAuthCancelled = "SECRET_AUTH_CANCELLED";
constexpr const char* kCodeNotFound = "SECRET_NOT_FOUND";
constexpr const char* kCodeUnavailable = "SECRET_STORE_UNAVAILABLE";
constexpr const char* kCodeInternal = "SECRET_STORE_INTERNAL";

NSString* const kItemDescriptor = @"BaseDeck";

template <typename T>
class ScopedCFRef {
 public:
  ScopedCFRef() = default;

  ~ScopedCFRef() {
    if (value_ != nullptr) {
      CFRelease(value_);
    }
  }

  T* out() { return &value_; }

  T get() const { return value_; }

 private:
  T value_ = nullptr;
};

class ScopedKeychainContent {
 public:
  ScopedKeychainContent() = default;

  ~ScopedKeychainContent() {
    if (data_ != nullptr) {
      SecKeychainItemFreeContent(nullptr, data_);
    }
  }

  UInt32* length_out() { return &length_; }

  void** data_out() { return &data_; }

  UInt32 length() const { return length_; }

  const void* data() const { return data_; }

 private:
  UInt32 length_ = 0;
  void* data_ = nullptr;
};

UInt32 ByteLength(const std::string& value) {
  return static_cast<UInt32>(value.size());
}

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

OSStatus FindGenericPasswordItem(
    const std::string& service,
    const std::string& account,
    UInt32* password_length,
    void** password_data,
    SecKeychainItemRef* item_ref) {
  return SecKeychainFindGenericPassword(
      nullptr,
      ByteLength(service),
      service.c_str(),
      ByteLength(account),
      account.c_str(),
      password_length,
      password_data,
      item_ref);
}

OSStatus CreateTrustedAccess(SecAccessRef* access_ref) {
  return SecAccessCreate(
      (__bridge CFStringRef)kItemDescriptor,
      nullptr,
      access_ref);
}

OSStatus CreateTrustedGenericPasswordItem(
    const std::string& service,
    const std::string& account,
    const std::string& value,
    SecKeychainItemRef* item_ref) {
  SecKeychainAttribute attributes[] = {
      {
          kSecServiceItemAttr,
          ByteLength(service),
          const_cast<char*>(service.c_str()),
      },
      {
          kSecAccountItemAttr,
          ByteLength(account),
          const_cast<char*>(account.c_str()),
      },
  };
  SecKeychainAttributeList attribute_list = {
      sizeof(attributes) / sizeof(attributes[0]),
      attributes,
  };

  ScopedCFRef<SecAccessRef> access_ref;
  OSStatus status = CreateTrustedAccess(access_ref.out());
  if (status != errSecSuccess) {
    return status;
  }

  return SecKeychainItemCreateFromContent(
      kSecGenericPasswordItemClass,
      &attribute_list,
      ByteLength(value),
      value.data(),
      nullptr,
      access_ref.get(),
      item_ref);
}

bool DecodeSecretOutput(
    napi_env env,
    const void* secret_data,
    UInt32 secret_length,
    napi_value* output) {
  NSData* data = [NSData dataWithBytes:secret_data length:secret_length];
  NSString* secret =
      [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  if (!secret) {
    ThrowError(env, kCodeInternal, "keychain secret is not valid UTF-8");
    return false;
  }

  napi_create_string_utf8(env, [secret UTF8String], NAPI_AUTO_LENGTH, output);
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
    ScopedCFRef<SecKeychainItemRef> item_ref;
    OSStatus status = FindGenericPasswordItem(
        service_utf8,
        account_utf8,
        nullptr,
        nullptr,
        item_ref.out());

    if (status == errSecSuccess) {
      status = SecKeychainItemModifyAttributesAndData(
          item_ref.get(),
          nullptr,
          ByteLength(value_utf8),
          value_utf8.data());
    } else if (status == errSecItemNotFound) {
      status = CreateTrustedGenericPasswordItem(
          service_utf8,
          account_utf8,
          value_utf8,
          item_ref.out());
    }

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
    ScopedKeychainContent content;
    OSStatus status = FindGenericPasswordItem(
        service_utf8,
        account_utf8,
        content.length_out(),
        content.data_out(),
        nullptr);
    if (status != errSecSuccess) {
      ThrowKeychainStatus(env, status, "get secret");
      return nullptr;
    }

    napi_value output;
    if (!DecodeSecretOutput(env, content.data(), content.length(), &output)) {
      return nullptr;
    }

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
    ScopedCFRef<SecKeychainItemRef> item_ref;
    OSStatus status = FindGenericPasswordItem(
        service_utf8,
        account_utf8,
        nullptr,
        nullptr,
        item_ref.out());
    if (status == errSecItemNotFound) {
      napi_value undefined_value;
      napi_get_undefined(env, &undefined_value);
      return undefined_value;
    }

    if (status != errSecSuccess) {
      ThrowKeychainStatus(env, status, "delete secret");
      return nullptr;
    }

    status = SecKeychainItemDelete(item_ref.get());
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

#if defined(__clang__)
#pragma clang diagnostic pop
#endif

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
