#include <node_api.h>

#define NOMINMAX
#include <windows.h>
#include <wincred.h>

#include <string>
#include <vector>

#pragma comment(lib, "Advapi32.lib")

namespace {

constexpr const char* kCodeAuthCancelled = "SECRET_AUTH_CANCELLED";
constexpr const char* kCodeNotFound = "SECRET_NOT_FOUND";
constexpr const char* kCodeUnavailable = "SECRET_STORE_UNAVAILABLE";
constexpr const char* kCodeInternal = "SECRET_STORE_INTERNAL";

constexpr wchar_t kCredentialNamespace[] = L"BaseDeck";

std::string ReadWindowsErrorMessage(DWORD error_code) {
  wchar_t* buffer = nullptr;
  const DWORD flags =
      FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM |
      FORMAT_MESSAGE_IGNORE_INSERTS;
  const DWORD length = FormatMessageW(
      flags,
      nullptr,
      error_code,
      MAKELANGID(LANG_NEUTRAL, SUBLANG_DEFAULT),
      reinterpret_cast<LPWSTR>(&buffer),
      0,
      nullptr);

  std::wstring message = length > 0 && buffer != nullptr
                             ? std::wstring(buffer, length)
                             : L"unknown Windows credential error";
  if (buffer != nullptr) {
    LocalFree(buffer);
  }

  while (!message.empty() &&
         (message.back() == L'\r' || message.back() == L'\n' ||
          message.back() == L' ')) {
    message.pop_back();
  }

  if (message.empty()) {
    message = L"unknown Windows credential error";
  }

  const int utf8_length = WideCharToMultiByte(
      CP_UTF8, 0, message.c_str(), static_cast<int>(message.size()), nullptr, 0,
      nullptr, nullptr);
  if (utf8_length <= 0) {
    return "unknown Windows credential error";
  }

  std::string result(static_cast<size_t>(utf8_length), '\0');
  WideCharToMultiByte(
      CP_UTF8, 0, message.c_str(), static_cast<int>(message.size()),
      result.data(), utf8_length, nullptr, nullptr);
  return result;
}

const char* MapErrorCode(DWORD error_code) {
  switch (error_code) {
    case ERROR_NOT_FOUND:
      return kCodeNotFound;
    case ERROR_NO_SUCH_LOGON_SESSION:
    case ERROR_NOT_CONNECTED:
      return kCodeUnavailable;
    default:
      return kCodeInternal;
  }
}

napi_value BuildError(
    napi_env env,
    const char* code,
    const std::string& message) {
  napi_value error_value = nullptr;
  napi_value code_value = nullptr;
  napi_value message_value = nullptr;
  napi_create_string_utf8(env, code, NAPI_AUTO_LENGTH, &code_value);
  napi_create_string_utf8(
      env, message.c_str(), message.size(), &message_value);
  napi_create_error(env, code_value, message_value, &error_value);
  return error_value;
}

void ThrowError(napi_env env, const char* code, const std::string& message) {
  napi_throw(env, BuildError(env, code, message));
}

void ThrowCredentialError(napi_env env, DWORD error_code, const char* action) {
  std::string message =
      std::string(action) + " failed (" + std::to_string(error_code) + "): " +
      ReadWindowsErrorMessage(error_code);
  ThrowError(env, MapErrorCode(error_code), message);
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

bool ReadUtf8String(
    napi_env env,
    napi_value value,
    const char* label,
    std::string* output) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    ThrowError(
        env,
        kCodeInternal,
        std::string("failed to read ") + label + " length");
    return false;
  }

  std::string buffer(length + 1, '\0');
  size_t written = 0;
  if (napi_get_value_string_utf8(
          env, value, buffer.data(), length + 1, &written) != napi_ok) {
    ThrowError(env, kCodeInternal, std::string("failed to read ") + label);
    return false;
  }

  buffer.resize(written);
  *output = std::move(buffer);
  return true;
}

std::wstring Utf8ToWide(const std::string& value) {
  if (value.empty()) {
    return std::wstring();
  }

  const int length = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, value.c_str(),
      static_cast<int>(value.size()), nullptr, 0);
  if (length <= 0) {
    return std::wstring();
  }

  std::wstring wide(static_cast<size_t>(length), L'\0');
  MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, value.c_str(),
      static_cast<int>(value.size()), wide.data(), length);
  return wide;
}

bool CreateUtf8Value(
    napi_env env,
    const char* data,
    size_t length,
    napi_value* result) {
  const char* source = data != nullptr ? data : "";
  if (napi_create_string_utf8(env, source, length, result) != napi_ok) {
    ThrowError(env, kCodeInternal, "failed to create result string");
    return false;
  }

  return true;
}

std::wstring BuildTargetName(
    const std::string& service,
    const std::string& account) {
  const std::wstring service_wide = Utf8ToWide(service);
  const std::wstring account_wide = Utf8ToWide(account);

  return std::wstring(kCredentialNamespace) + L":" +
         std::to_wstring(service_wide.size()) + L":" + service_wide + L":" +
         std::to_wstring(account_wide.size()) + L":" + account_wide;
}

napi_value SetSecret(napi_env env, napi_callback_info info) {
  napi_value argv[3];
  if (!ReadNapiArgs(env, info, 3, argv)) {
    return nullptr;
  }

  std::string service;
  std::string account;
  std::string value;
  if (!ReadUtf8String(env, argv[0], "service", &service) ||
      !ReadUtf8String(env, argv[1], "account", &account) ||
      !ReadUtf8String(env, argv[2], "value", &value)) {
    return nullptr;
  }

  std::wstring target_name = BuildTargetName(service, account);
  std::wstring user_name = Utf8ToWide(account);

  CREDENTIALW credential = {};
  credential.Type = CRED_TYPE_GENERIC;
  credential.TargetName = const_cast<LPWSTR>(target_name.c_str());
  credential.UserName =
      user_name.empty() ? nullptr : const_cast<LPWSTR>(user_name.c_str());
  credential.CredentialBlobSize = static_cast<DWORD>(value.size());
  credential.CredentialBlob = value.empty()
                                  ? nullptr
                                  : reinterpret_cast<LPBYTE>(value.data());
  credential.Persist = CRED_PERSIST_LOCAL_MACHINE;

  if (!CredWriteW(&credential, 0)) {
    ThrowCredentialError(env, GetLastError(), "set secret");
    return nullptr;
  }

  return nullptr;
}

napi_value GetSecret(napi_env env, napi_callback_info info) {
  napi_value argv[2];
  if (!ReadNapiArgs(env, info, 2, argv)) {
    return nullptr;
  }

  std::string service;
  std::string account;
  if (!ReadUtf8String(env, argv[0], "service", &service) ||
      !ReadUtf8String(env, argv[1], "account", &account)) {
    return nullptr;
  }

  std::wstring target_name = BuildTargetName(service, account);
  PCREDENTIALW credential = nullptr;
  if (!CredReadW(target_name.c_str(), CRED_TYPE_GENERIC, 0, &credential)) {
    ThrowCredentialError(env, GetLastError(), "get secret");
    return nullptr;
  }

  std::vector<char> value;
  if (credential->CredentialBlobSize > 0 && credential->CredentialBlob != nullptr) {
    const char* start =
        reinterpret_cast<const char*>(credential->CredentialBlob);
    value.assign(start, start + credential->CredentialBlobSize);
  }

  napi_value result = nullptr;
  const bool ok = CreateUtf8Value(env, value.data(), value.size(), &result);
  CredFree(credential);
  return ok ? result : nullptr;
}

napi_value DeleteSecret(napi_env env, napi_callback_info info) {
  napi_value argv[2];
  if (!ReadNapiArgs(env, info, 2, argv)) {
    return nullptr;
  }

  std::string service;
  std::string account;
  if (!ReadUtf8String(env, argv[0], "service", &service) ||
      !ReadUtf8String(env, argv[1], "account", &account)) {
    return nullptr;
  }

  std::wstring target_name = BuildTargetName(service, account);
  if (!CredDeleteW(target_name.c_str(), CRED_TYPE_GENERIC, 0)) {
    const DWORD error_code = GetLastError();
    if (error_code != ERROR_NOT_FOUND) {
      ThrowCredentialError(env, error_code, "delete secret");
      return nullptr;
    }
  }

  return nullptr;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
      {"setSecret", nullptr, SetSecret, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"getSecret", nullptr, GetSecret, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"deleteSecret", nullptr, DeleteSecret, nullptr, nullptr, nullptr,
       napi_default, nullptr},
  };

  if (napi_define_properties(
          env,
          exports,
          sizeof(descriptors) / sizeof(descriptors[0]),
          descriptors) != napi_ok) {
    ThrowError(env, kCodeInternal, "failed to define exports");
    return nullptr;
  }

  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
