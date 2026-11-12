// Offline DXC optimizer diagnostic. No adapter/device, compilation or dispatch.
// Use the exact producing dxcompiler.dll and canonical -Odump option sequence.
// A full-pipeline equivalence check must precede intermediate-IR attribution;
// -print-module is an observation boundary, not evidence of equivalence itself.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objbase.h>
#include <oleauto.h>
#include <dxcapi.h>
#include <wrl/client.h>
#include <fcntl.h>
#include <io.h>
#include <cstdio>
#include <cstdint>
#include <filesystem>
#include <stdexcept>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
namespace {
constexpr DWORD kInputCap = 16u * 1024u * 1024u;

[[noreturn]] void WinFailure(const char* operation) {
  throw std::runtime_error(std::string(operation) + " failed, Win32=" +
                           std::to_string(GetLastError()));
}
void Check(HRESULT hr, const char* operation) {
  if (FAILED(hr)) {
    char text[32];
    std::snprintf(text, sizeof(text), "0x%08lX", static_cast<unsigned long>(hr));
    throw std::runtime_error(std::string(operation) + " failed, HRESULT=" + text);
  }
}
class File {
 public:
  explicit File(HANDLE value) : value_(value) {}
  ~File() { if (value_ != INVALID_HANDLE_VALUE) CloseHandle(value_); }
  File(const File&) = delete;
  File& operator=(const File&) = delete;
  HANDLE get() const { return value_; }
 private:
  HANDLE value_;
};
class Library {
 public:
  explicit Library(const wchar_t* path) {
    value_ = LoadLibraryExW(path, nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
    if (!value_) WinFailure("LoadLibraryExW");
  }
  ~Library() { FreeLibrary(value_); }
  Library(const Library&) = delete;
  Library& operator=(const Library&) = delete;
  HMODULE get() const { return value_; }
 private:
  HMODULE value_ = nullptr;
};

void AbsolutePath(const wchar_t* path) {
  if (!path || !*path || !std::filesystem::path(path).is_absolute())
    throw std::runtime_error("DLL, input and output paths must be absolute");
}

std::vector<uint8_t> ReadModule(const wchar_t* path) {
  File file(CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, nullptr,
                        OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, nullptr));
  if (file.get() == INVALID_HANDLE_VALUE) WinFailure("Open input");
  if (GetFileType(file.get()) != FILE_TYPE_DISK)
    throw std::runtime_error("Input must be a disk file");
  LARGE_INTEGER size{};
  if (!GetFileSizeEx(file.get(), &size)) WinFailure("GetFileSizeEx");
  if (size.QuadPart <= 0 || size.QuadPart > kInputCap)
    throw std::runtime_error("Input must contain 1..16777216 bytes");
  std::vector<uint8_t> bytes(static_cast<size_t>(size.QuadPart));
  DWORD done = 0;
  while (done < bytes.size()) {
    DWORD count = 0;
    if (!ReadFile(file.get(), bytes.data() + done,
                  static_cast<DWORD>(bytes.size() - done), &count, nullptr))
      WinFailure("Read input");
    if (!count) throw std::runtime_error("Input truncated while reading");
    done += count;
  }
  return bytes;
}

void WriteModule(const wchar_t* path, IDxcBlob* blob) {
  if (!blob || !blob->GetBufferSize())
    throw std::runtime_error("Optimizer returned no binary module");
  File file(CreateFileW(path, GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                        FILE_ATTRIBUTE_NORMAL, nullptr));
  if (file.get() == INVALID_HANDLE_VALUE) WinFailure("Create exclusive output");
  const auto* data = static_cast<const uint8_t*>(blob->GetBufferPointer());
  size_t done = 0, size = blob->GetBufferSize();
  while (done < size) {
    DWORD count = 0;
    const DWORD chunk = static_cast<DWORD>((size - done) > kInputCap ? kInputCap : size - done);
    if (!WriteFile(file.get(), data + done, chunk, &count, nullptr)) WinFailure("Write output");
    if (!count) throw std::runtime_error("Zero-length output write");
    done += count;
  }
  if (!FlushFileBuffers(file.get())) WinFailure("Flush output");
  // On I/O failure a partial NEW output is deliberately retained, never retried
  // or silently replaced. Caller must retain terminal status with its evidence.
}
}  // namespace

int wmain(int argc, wchar_t** argv) {
  try {
    if (argc < 5) {
      std::fputs("Usage: dxc-ir-probe ABS_DXCOMPILER_DLL ABS_INPUT.bc NEW_ABS_OUTPUT.bc pass-args...\n", stderr);
      return 2;
    }
    for (int i = 1; i <= 3; ++i) AbsolutePath(argv[i]);
    if (_setmode(_fileno(stdout), _O_BINARY) == -1)
      throw std::runtime_error("Cannot set binary stdout");
    const auto input = ReadModule(argv[2]);
    Library library(argv[1]); // Must outlive every DXC COM interface below.
    const auto create = reinterpret_cast<DxcCreateInstanceProc>(
        GetProcAddress(library.get(), "DxcCreateInstance"));
    if (!create) WinFailure("GetProcAddress(DxcCreateInstance)");
    ComPtr<IDxcUtils> utils;
    ComPtr<IDxcOptimizer> optimizer;
    Check(create(CLSID_DxcUtils, IID_PPV_ARGS(utils.GetAddressOf())), "Create DxcUtils");
    Check(create(CLSID_DxcOptimizer, IID_PPV_ARGS(optimizer.GetAddressOf())), "Create DxcOptimizer");
    ComPtr<IDxcBlobEncoding> blob;
    Check(utils->CreateBlob(input.data(), static_cast<UINT32>(input.size()), DXC_CP_ACP,
                            blob.GetAddressOf()), "Create binary input blob");
    std::vector<LPCWSTR> options;
    for (int i = 4; i < argc; ++i) options.push_back(argv[i]);
    ComPtr<IDxcBlob> output;
    ComPtr<IDxcBlobEncoding> text;
    const HRESULT result = optimizer->RunOptimizer(blob.Get(), options.data(),
        static_cast<UINT32>(options.size()), output.GetAddressOf(), text.GetAddressOf());
    if (text && text->GetBufferSize()) {
      ComPtr<IDxcBlobUtf8> utf8;
      Check(utils->GetBlobAsUtf8(text.Get(), utf8.GetAddressOf()), "Decode optimizer text");
      if (std::fwrite(utf8->GetStringPointer(), 1, utf8->GetStringLength(), stdout) != utf8->GetStringLength()
          || std::fflush(stdout) != 0)
        throw std::runtime_error("Cannot write optimizer text to stdout");
    }
    Check(result, "RunOptimizer");
    WriteModule(argv[3], output.Get());
    std::fprintf(stderr, "Optimizer completed; new module bytes=%zu\n", output->GetBufferSize());
    return 0;
  } catch (const std::exception& error) {
    std::fprintf(stderr, "dxc-ir-probe: %s\n", error.what());
    return 1;
  }
}
