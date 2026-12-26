#include "pos_hardware_channel.h"

#include <dbt.h>
#include <mmsystem.h>
#include <setupapi.h>
#include <shellapi.h>
#include <winspool.h>

#include <flutter/event_stream_handler_functions.h>
#include <flutter/standard_method_codec.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <cwctype>
#include <set>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "utils.h"

namespace {

constexpr char kMethodChannelName[] = "com.selfx.pos/hardware";
constexpr char kEventChannelName[] = "com.selfx.pos/hardware_events";

constexpr wchar_t kAutoStartRegSubKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
constexpr wchar_t kAutoStartValueName[] = L"SelfXRetailPOS";
constexpr wchar_t kCfdWindowClassName[] = L"SELFX_POS_CFD_WINDOW";

constexpr double kPi = 3.14159265358979323846;

// GUID_DEVCLASS_PORTS = {4D36E978-E325-11CE-BFC1-08002BE10318}
constexpr GUID kGuidDevClassPorts = {
    0x4D36E978,
    0xE325,
    0x11CE,
    {0xBF, 0xC1, 0x08, 0x00, 0x2B, 0xE1, 0x03, 0x18}};

// GUID_DEVINTERFACE_USB_DEVICE = {A5DCBF10-6530-11D2-901F-00C04FB951ED}
constexpr GUID kGuidDevInterfaceUsbDevice = {
    0xA5DCBF10,
    0x6530,
    0x11D2,
    {0x90, 0x1F, 0x00, 0xC0, 0x4F, 0xB9, 0x51, 0xED}};

// Single in-memory WAV buffer guarded by mutex so PlaySoundW(SND_MEMORY |
// SND_ASYNC) never reads freed memory and never spawns unbounded ::Beep threads
// (F-56).
std::mutex g_audio_mutex;
std::vector<uint8_t> g_active_wav_buffer;

std::wstring Utf16FromUtf8(const std::string& utf8) {
  if (utf8.empty()) {
    return std::wstring();
  }
  const int needed = ::MultiByteToWideChar(
      CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  if (needed <= 0) {
    return std::wstring();
  }
  std::wstring out(static_cast<size_t>(needed), L'\0');
  const int written = ::MultiByteToWideChar(
      CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(),
      needed);
  if (written <= 0) {
    return std::wstring();
  }
  return out;
}

std::wstring ToLowerW(std::wstring s) {
  std::transform(s.begin(), s.end(), s.begin(), [](wchar_t ch) {
    return static_cast<wchar_t>(std::towlower(ch));
  });
  return s;
}

std::string FormatWin32Error(const char* op, DWORD err) {
  return std::string(op) + " failed (Win32 error " + std::to_string(err) + ")";
}

std::wstring FormatRupeesFromPaise(int64_t paise) {
  const bool negative = paise < 0;
  const int64_t abs_paise = negative ? -paise : paise;
  const int64_t whole = abs_paise / 100;
  const int64_t frac = abs_paise % 100;
  wchar_t buf[64] = {};
  std::swprintf(buf, sizeof(buf) / sizeof(buf[0]), L"%ls\u20B9%lld.%02lld",
                negative ? L"-" : L"", static_cast<long long>(whole),
                static_cast<long long>(frac));
  return std::wstring(buf);
}

std::wstring FormatQtyLabel(double qty) {
  wchar_t buf[48] = {};
  const double rounded = std::round(qty);
  if (std::fabs(qty - rounded) < 0.0005) {
    std::swprintf(buf, sizeof(buf) / sizeof(buf[0]), L"x %lld",
                  static_cast<long long>(rounded));
  } else {
    std::swprintf(buf, sizeof(buf) / sizeof(buf[0]), L"x %.3f", qty);
  }
  return std::wstring(buf);
}

const flutter::EncodableValue* LookupArg(const flutter::EncodableMap* args,
                                         const char* key) {
  if (!args) return nullptr;
  auto it = args->find(flutter::EncodableValue(key));
  if (it == args->end()) return nullptr;
  return &it->second;
}

std::string GetStringArg(const flutter::EncodableMap* args, const char* key,
                         const std::string& fallback = "") {
  const auto* v = LookupArg(args, key);
  if (!v) return fallback;
  if (const auto* s = std::get_if<std::string>(v)) {
    return *s;
  }
  return fallback;
}

int GetIntArg(const flutter::EncodableMap* args, const char* key,
              int fallback) {
  const auto* v = LookupArg(args, key);
  if (!v) return fallback;
  if (const auto* i32 = std::get_if<int32_t>(v)) {
    return static_cast<int>(*i32);
  }
  if (const auto* i64 = std::get_if<int64_t>(v)) {
    return static_cast<int>(*i64);
  }
  if (const auto* d = std::get_if<double>(v)) {
    return static_cast<int>(*d);
  }
  return fallback;
}

int64_t GetInt64Arg(const flutter::EncodableMap* args, const char* key,
                    int64_t fallback) {
  const auto* v = LookupArg(args, key);
  if (!v) return fallback;
  if (const auto* i32 = std::get_if<int32_t>(v)) {
    return static_cast<int64_t>(*i32);
  }
  if (const auto* i64 = std::get_if<int64_t>(v)) {
    return *i64;
  }
  if (const auto* d = std::get_if<double>(v)) {
    return static_cast<int64_t>(std::llround(*d));
  }
  return fallback;
}

double GetDoubleArg(const flutter::EncodableMap* args, const char* key,
                    double fallback) {
  const auto* v = LookupArg(args, key);
  if (!v) return fallback;
  if (const auto* d = std::get_if<double>(v)) {
    return *d;
  }
  if (const auto* i32 = std::get_if<int32_t>(v)) {
    return static_cast<double>(*i32);
  }
  if (const auto* i64 = std::get_if<int64_t>(v)) {
    return static_cast<double>(*i64);
  }
  return fallback;
}

bool GetBoolArg(const flutter::EncodableMap* args, const char* key,
                bool fallback) {
  const auto* v = LookupArg(args, key);
  if (!v) return fallback;
  if (const auto* b = std::get_if<bool>(v)) {
    return *b;
  }
  return fallback;
}

bool GetBytesArg(const flutter::EncodableMap* args, const char* key,
                 std::vector<uint8_t>* out) {
  const auto* v = LookupArg(args, key);
  if (!v) return false;
  if (const auto* bytes = std::get_if<std::vector<uint8_t>>(v)) {
    *out = *bytes;
    return true;
  }
  if (const auto* list = std::get_if<flutter::EncodableList>(v)) {
    out->clear();
    out->reserve(list->size());
    for (const auto& item : *list) {
      if (const auto* i32 = std::get_if<int32_t>(&item)) {
        out->push_back(static_cast<uint8_t>(*i32 & 0xFF));
      } else if (const auto* i64 = std::get_if<int64_t>(&item)) {
        out->push_back(static_cast<uint8_t>(*i64 & 0xFF));
      }
    }
    return true;
  }
  return false;
}

// Filters out non-physical virtual Windows printers (PDF/XPS/Fax/OneNote).
bool IsVirtualPrinter(const std::wstring& name, const std::wstring& driver) {
  const std::wstring n = ToLowerW(name);
  const std::wstring d = ToLowerW(driver);
  if (n.find(L"microsoft print to pdf") != std::wstring::npos ||
      d.find(L"microsoft print to pdf") != std::wstring::npos) {
    return true;
  }
  if (n.find(L"microsoft xps document writer") != std::wstring::npos ||
      d.find(L"microsoft xps document writer") != std::wstring::npos) {
    return true;
  }
  if (n.find(L"onenote") != std::wstring::npos ||
      n.find(L"send to onenote") != std::wstring::npos ||
      d.find(L"onenote") != std::wstring::npos) {
    return true;
  }
  if (n == L"fax" || n.find(L"microsoft shared fax") != std::wstring::npos ||
      d.find(L"microsoft shared fax") != std::wstring::npos) {
    return true;
  }
  return false;
}

std::wstring GetDefaultPrinterNameW() {
  DWORD len = 0;
  ::GetDefaultPrinterW(nullptr, &len);
  if (len == 0) {
    return std::wstring();
  }
  std::wstring buf(static_cast<size_t>(len), L'\0');
  if (!::GetDefaultPrinterW(buf.data(), &len)) {
    return std::wstring();
  }
  if (!buf.empty() && buf.back() == L'\0') {
    buf.pop_back();
  }
  return buf;
}

flutter::EncodableList EnumeratePhysicalPrinters(std::string* out_error) {
  flutter::EncodableList result;
  DWORD needed = 0;
  DWORD returned = 0;
  const DWORD flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
  ::EnumPrintersW(flags, nullptr, 2, nullptr, 0, &needed, &returned);
  if (needed == 0) {
    const DWORD err = ::GetLastError();
    if (err != ERROR_SUCCESS && err != ERROR_INSUFFICIENT_BUFFER) {
      if (out_error) *out_error = FormatWin32Error("EnumPrintersW", err);
    }
    return result;
  }

  std::vector<BYTE> buffer(static_cast<size_t>(needed));
  if (!::EnumPrintersW(flags, nullptr, 2, buffer.data(), needed, &needed,
                       &returned)) {
    if (out_error) {
      *out_error = FormatWin32Error("EnumPrintersW", ::GetLastError());
    }
    return result;
  }

  const std::wstring default_lower = ToLowerW(GetDefaultPrinterNameW());
  const auto* infos = reinterpret_cast<const PRINTER_INFO_2W*>(buffer.data());

  for (DWORD i = 0; i < returned; ++i) {
    const PRINTER_INFO_2W& info = infos[i];
    const std::wstring name_w =
        info.pPrinterName ? std::wstring(info.pPrinterName) : std::wstring();
    const std::wstring port_w =
        info.pPortName ? std::wstring(info.pPortName) : std::wstring();
    const std::wstring driver_w =
        info.pDriverName ? std::wstring(info.pDriverName) : std::wstring();

    if (name_w.empty() || IsVirtualPrinter(name_w, driver_w)) {
      continue;
    }

    const bool work_offline =
        (info.Attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0;
    const DWORD bad_status_mask =
        PRINTER_STATUS_OFFLINE | PRINTER_STATUS_ERROR |
        PRINTER_STATUS_NOT_AVAILABLE | PRINTER_STATUS_PAPER_OUT |
        PRINTER_STATUS_DOOR_OPEN;
    const bool status_bad = (info.Status & bad_status_mask) != 0;
    const bool is_online = !work_offline && !status_bad;
    const bool is_default =
        !default_lower.empty() && (ToLowerW(name_w) == default_lower);

    const std::string name_utf8 = Utf8FromUtf16(name_w.c_str());
    const std::string port_utf8 = Utf8FromUtf16(port_w.c_str());
    const std::string driver_utf8 = Utf8FromUtf16(driver_w.c_str());
    std::string detail = port_utf8;
    if (!driver_utf8.empty()) {
      if (!detail.empty()) detail += " - ";
      detail += driver_utf8;
    }

    flutter::EncodableMap entry;
    entry[flutter::EncodableValue("name")] = flutter::EncodableValue(name_utf8);
    entry[flutter::EncodableValue("id")] = flutter::EncodableValue(name_utf8);
    entry[flutter::EncodableValue("port")] = flutter::EncodableValue(port_utf8);
    entry[flutter::EncodableValue("driver")] =
        flutter::EncodableValue(driver_utf8);
    entry[flutter::EncodableValue("detail")] = flutter::EncodableValue(detail);
    entry[flutter::EncodableValue("status")] =
        flutter::EncodableValue(static_cast<int32_t>(info.Status));
    entry[flutter::EncodableValue("isOnline")] =
        flutter::EncodableValue(is_online);
    entry[flutter::EncodableValue("connected")] =
        flutter::EncodableValue(is_online);
    entry[flutter::EncodableValue("isDefault")] =
        flutter::EncodableValue(is_default);
    result.push_back(flutter::EncodableValue(std::move(entry)));
  }

  return result;
}

// Resolves a default physical printer name when the caller does not specify one:
//  1. Windows default printer if non-virtual (verified via EnumPrintersW driver check).
//  2. First online physical printer (skipping PDF/XPS/Fax/OneNote virtual printers).
//  3. First installed physical printer even if driver reports offline quirks.
//  4. Empty string only when zero physical printers exist in Windows.
std::string ResolveDefaultPhysicalPrinterName() {
  DWORD needed = 0;
  DWORD returned = 0;
  const DWORD flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
  ::EnumPrintersW(flags, nullptr, 2, nullptr, 0, &needed, &returned);
  if (needed == 0) {
    return std::string();
  }

  std::vector<BYTE> buffer(static_cast<size_t>(needed));
  if (!::EnumPrintersW(flags, nullptr, 2, buffer.data(), needed, &needed,
                       &returned)) {
    return std::string();
  }

  const std::wstring default_raw = GetDefaultPrinterNameW();
  const bool default_name_candidate =
      !default_raw.empty() && !IsVirtualPrinter(default_raw, L"");
  const std::wstring default_lower =
      default_name_candidate ? ToLowerW(default_raw) : std::wstring();

  std::string matched_default;
  std::string first_online;
  std::string first_any;

  const auto* infos = reinterpret_cast<const PRINTER_INFO_2W*>(buffer.data());
  for (DWORD i = 0; i < returned; ++i) {
    const PRINTER_INFO_2W& info = infos[i];
    const std::wstring name_w =
        info.pPrinterName ? std::wstring(info.pPrinterName) : std::wstring();
    const std::wstring driver_w =
        info.pDriverName ? std::wstring(info.pDriverName) : std::wstring();

    if (name_w.empty() || IsVirtualPrinter(name_w, driver_w)) {
      continue;
    }

    const std::string name_utf8 = Utf8FromUtf16(name_w.c_str());
    if (name_utf8.empty()) {
      continue;
    }

    if (default_name_candidate && matched_default.empty() &&
        ToLowerW(name_w) == default_lower) {
      matched_default = name_utf8;
    }

    const bool work_offline =
        (info.Attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0;
    const DWORD bad_status_mask =
        PRINTER_STATUS_OFFLINE | PRINTER_STATUS_ERROR |
        PRINTER_STATUS_NOT_AVAILABLE | PRINTER_STATUS_PAPER_OUT |
        PRINTER_STATUS_DOOR_OPEN;
    const bool status_bad = (info.Status & bad_status_mask) != 0;
    const bool is_online = !work_offline && !status_bad;

    if (is_online && first_online.empty()) {
      first_online = name_utf8;
    }
    if (first_any.empty()) {
      first_any = name_utf8;
    }
  }

  if (!matched_default.empty()) return matched_default;
  if (!first_online.empty()) return first_online;
  return first_any;
}

bool WriteRawEscPosPrinter(const std::string& printer_name,
                           const std::vector<uint8_t>& bytes,
                           std::string* out_error) {
  if (printer_name.empty()) {
    if (out_error) *out_error = "Printer name is required.";
    return false;
  }
  if (bytes.empty()) {
    if (out_error) *out_error = "ESC/POS byte payload is empty.";
    return false;
  }

  std::wstring w_printer = Utf16FromUtf8(printer_name);
  HANDLE h_printer = nullptr;
  if (!::OpenPrinterW(w_printer.data(), &h_printer, nullptr) || !h_printer) {
    if (out_error) {
      *out_error = FormatWin32Error("OpenPrinterW", ::GetLastError());
    }
    return false;
  }

  std::wstring doc_name = L"SelfX POS Receipt";
  std::wstring data_type = L"RAW";
  DOC_INFO_1W doc_info{};
  doc_info.pDocName = doc_name.data();
  doc_info.pOutputFile = nullptr;
  doc_info.pDatatype = data_type.data();

  bool ok = false;
  bool doc_started = false;
  bool page_started = false;

  const DWORD job_id = ::StartDocPrinterW(
      h_printer, 1, reinterpret_cast<LPBYTE>(&doc_info));
  if (job_id == 0) {
    if (out_error) {
      *out_error = FormatWin32Error("StartDocPrinterW", ::GetLastError());
    }
  } else {
    doc_started = true;
    if (!::StartPagePrinter(h_printer)) {
      if (out_error) {
        *out_error = FormatWin32Error("StartPagePrinter", ::GetLastError());
      }
    } else {
      page_started = true;
      size_t offset = 0;
      ok = true;
      while (offset < bytes.size()) {
        const DWORD chunk_len = static_cast<DWORD>(
            std::min<size_t>(bytes.size() - offset, 65536));
        DWORD written = 0;
        const BOOL write_ok = ::WritePrinter(
            h_printer,
            const_cast<uint8_t*>(bytes.data() + offset),
            chunk_len,
            &written);
        if (!write_ok || written == 0) {
          if (out_error) {
            *out_error = FormatWin32Error("WritePrinter", ::GetLastError());
          }
          ok = false;
          break;
        }
        offset += static_cast<size_t>(written);
      }
    }
  }

  if (page_started) ::EndPagePrinter(h_printer);
  if (doc_started) ::EndDocPrinter(h_printer);
  ::ClosePrinter(h_printer);
  return ok;
}

std::wstring GetSetupDiStringProp(HDEVINFO dev_info,
                                  SP_DEVINFO_DATA* dev_data,
                                  DWORD prop) {
  DWORD data_type = 0;
  DWORD needed = 0;
  ::SetupDiGetDeviceRegistryPropertyW(dev_info, dev_data, prop, &data_type,
                                      nullptr, 0, &needed);
  if (needed == 0) return std::wstring();
  // Always reserve an extra trailing NUL wchar_t so malformed registry values
  // cannot cause an out-of-bounds read (F-25).
  std::vector<BYTE> buf(static_cast<size_t>(needed) + sizeof(wchar_t), 0);
  if (!::SetupDiGetDeviceRegistryPropertyW(dev_info, dev_data, prop, &data_type,
                                           buf.data(), needed, &needed)) {
    return std::wstring();
  }
  const auto* wstr = reinterpret_cast<const wchar_t*>(buf.data());
  const size_t max_chars = buf.size() / sizeof(wchar_t);
  return std::wstring(wstr, ::wcsnlen(wstr, max_chars));
}

std::wstring ExtractComPortFromFriendlyName(const std::wstring& friendly) {
  const size_t open = friendly.rfind(L"(COM");
  if (open == std::wstring::npos) return std::wstring();
  const size_t close = friendly.find(L')', open + 1);
  if (close == std::wstring::npos || close <= open + 1) return std::wstring();
  return friendly.substr(open + 1, close - open - 1);
}

flutter::EncodableList EnumerateSerialPorts() {
  flutter::EncodableList result;
  std::set<std::wstring> seen_ports;

  // 1. SetupAPI enumeration of active Ports class devices (USB serial scales +
  //    Windows Bluetooth SPP virtual COM ports)
  HDEVINFO dev_info = ::SetupDiGetClassDevsW(
      &kGuidDevClassPorts, nullptr, nullptr, DIGCF_PRESENT);
  if (dev_info != INVALID_HANDLE_VALUE) {
    SP_DEVINFO_DATA dev_data{};
    dev_data.cbSize = sizeof(SP_DEVINFO_DATA);
    for (DWORD idx = 0; ::SetupDiEnumDeviceInfo(dev_info, idx, &dev_data);
         ++idx) {
      std::wstring port_w;
      HKEY reg_key = ::SetupDiOpenDevRegKey(
          dev_info, &dev_data, DICS_FLAG_GLOBAL, 0, DIREG_DEV, KEY_READ);
      const HKEY kInvalidHkey = reinterpret_cast<HKEY>(INVALID_HANDLE_VALUE);
      if (reg_key != kInvalidHkey && reg_key != nullptr) {
        wchar_t port_buf[64] = {};
        DWORD buf_bytes = static_cast<DWORD>(sizeof(port_buf) - sizeof(wchar_t));
        DWORD reg_type = 0;
        if (::RegQueryValueExW(reg_key, L"PortName", nullptr, &reg_type,
                               reinterpret_cast<LPBYTE>(port_buf),
                               &buf_bytes) == ERROR_SUCCESS &&
            (reg_type == REG_SZ || reg_type == REG_EXPAND_SZ)) {
          port_buf[63] = L'\0';
          const size_t max_chars =
              std::min<size_t>(buf_bytes / sizeof(wchar_t), 63);
          port_w.assign(port_buf, ::wcsnlen(port_buf, max_chars));
        }
        ::RegCloseKey(reg_key);
      }

      const std::wstring friendly_w =
          GetSetupDiStringProp(dev_info, &dev_data, SPDRP_FRIENDLYNAME);
      const std::wstring desc_w =
          GetSetupDiStringProp(dev_info, &dev_data, SPDRP_DEVICEDESC);
      const std::wstring hwid_w =
          GetSetupDiStringProp(dev_info, &dev_data, SPDRP_HARDWAREID);

      if (port_w.empty()) {
        port_w = ExtractComPortFromFriendlyName(friendly_w);
      }
      const std::wstring port_lower = ToLowerW(port_w);
      if (port_lower.rfind(L"com", 0) != 0) {
        continue;
      }
      if (!seen_ports.insert(port_lower).second) {
        continue;
      }

      const std::wstring friendly_lower = ToLowerW(friendly_w);
      const std::wstring hwid_lower = ToLowerW(hwid_w);
      const bool is_bluetooth =
          hwid_lower.find(L"bthenum") != std::wstring::npos ||
          friendly_lower.find(L"bluetooth") != std::wstring::npos;

      const std::string port_utf8 = Utf8FromUtf16(port_w.c_str());
      const std::string name_utf8 = !friendly_w.empty()
                                        ? Utf8FromUtf16(friendly_w.c_str())
                                        : port_utf8;
      const std::string detail_utf8 =
          !desc_w.empty()
              ? Utf8FromUtf16(desc_w.c_str())
              : (is_bluetooth ? "Bluetooth SPP COM Port" : "COM Serial Port");

      flutter::EncodableMap entry;
      entry[flutter::EncodableValue("port")] =
          flutter::EncodableValue(port_utf8);
      entry[flutter::EncodableValue("id")] = flutter::EncodableValue(port_utf8);
      entry[flutter::EncodableValue("name")] =
          flutter::EncodableValue(name_utf8);
      entry[flutter::EncodableValue("detail")] =
          flutter::EncodableValue(detail_utf8);
      entry[flutter::EncodableValue("isBluetooth")] =
          flutter::EncodableValue(is_bluetooth);
      entry[flutter::EncodableValue("connected")] =
          flutter::EncodableValue(true);
      result.push_back(flutter::EncodableValue(std::move(entry)));
    }
    ::SetupDiDestroyDeviceInfoList(dev_info);
  }

  // 2. Registry SERIALCOMM fallback so virtual COM drivers missed by SetupAPI
  //    are still discovered.
  HKEY serial_key = nullptr;
  if (::RegOpenKeyExW(HKEY_LOCAL_MACHINE, L"HARDWARE\\DEVICEMAP\\SERIALCOMM", 0,
                      KEY_READ, &serial_key) == ERROR_SUCCESS) {
    DWORD idx = 0;
    while (true) {
      wchar_t val_name[256] = {};
      DWORD val_name_len = 255;
      wchar_t data[64] = {};
      DWORD data_bytes = static_cast<DWORD>(sizeof(data) - sizeof(wchar_t));
      DWORD reg_type = 0;
      const LONG st = ::RegEnumValueW(
          serial_key, idx++, val_name, &val_name_len, nullptr, &reg_type,
          reinterpret_cast<LPBYTE>(data), &data_bytes);
      if (st == ERROR_NO_MORE_ITEMS) break;
      if (st != ERROR_SUCCESS || reg_type != REG_SZ) continue;

      val_name[255] = L'\0';
      data[63] = L'\0';
      const size_t max_chars =
          std::min<size_t>(data_bytes / sizeof(wchar_t), 63);
      const std::wstring port_w(data, ::wcsnlen(data, max_chars));
      const std::wstring port_lower = ToLowerW(port_w);
      if (port_lower.rfind(L"com", 0) != 0) continue;
      if (!seen_ports.insert(port_lower).second) continue;

      const std::wstring src_lower = ToLowerW(std::wstring(val_name));
      const bool is_bt = src_lower.find(L"bth") != std::wstring::npos;
      const std::string port_utf8 = Utf8FromUtf16(port_w.c_str());

      flutter::EncodableMap entry;
      entry[flutter::EncodableValue("port")] =
          flutter::EncodableValue(port_utf8);
      entry[flutter::EncodableValue("id")] = flutter::EncodableValue(port_utf8);
      entry[flutter::EncodableValue("name")] =
          flutter::EncodableValue(port_utf8);
      entry[flutter::EncodableValue("detail")] = flutter::EncodableValue(
          is_bt ? "Bluetooth SPP COM Port" : "Windows Serial Port");
      entry[flutter::EncodableValue("isBluetooth")] =
          flutter::EncodableValue(is_bt);
      entry[flutter::EncodableValue("connected")] =
          flutter::EncodableValue(true);
      result.push_back(flutter::EncodableValue(std::move(entry)));
    }
    ::RegCloseKey(serial_key);
  }

  return result;
}

bool NormalizeComPortPath(const std::string& raw_port,
                          std::wstring* out_device_path,
                          std::string* out_error) {
  std::string trimmed = raw_port;
  while (!trimmed.empty() && trimmed.front() == ' ') trimmed.erase(0, 1);
  while (!trimmed.empty() && trimmed.back() == ' ') trimmed.pop_back();
  if (trimmed.rfind("\\\\.\\", 0) == 0) {
    trimmed = trimmed.substr(4);
  }
  if (trimmed.size() < 4 || trimmed.size() > 7) {
    if (out_error) *out_error = "Invalid COM port name: " + raw_port;
    return false;
  }
  if ((trimmed[0] != 'C' && trimmed[0] != 'c') ||
      (trimmed[1] != 'O' && trimmed[1] != 'o') ||
      (trimmed[2] != 'M' && trimmed[2] != 'm')) {
    if (out_error) *out_error = "Port must be a Windows COM port (e.g. COM3).";
    return false;
  }
  for (size_t i = 3; i < trimmed.size(); ++i) {
    if (trimmed[i] < '0' || trimmed[i] > '9') {
      if (out_error) *out_error = "Invalid COM port number: " + raw_port;
      return false;
    }
  }
  *out_device_path = L"\\\\.\\" + Utf16FromUtf8(trimmed);
  return true;
}

HANDLE OpenConfiguredSerialPort(const std::string& port, int baud_rate,
                                int data_bits, const std::string& parity,
                                int stop_bits, int read_timeout_ms,
                                bool preserve_modem_lines,
                                std::string* out_error) {
  std::wstring device_path;
  if (!NormalizeComPortPath(port, &device_path, out_error)) {
    return INVALID_HANDLE_VALUE;
  }

  HANDLE h = ::CreateFileW(device_path.c_str(), GENERIC_READ | GENERIC_WRITE, 0,
                           nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL,
                           nullptr);
  if (h == INVALID_HANDLE_VALUE) {
    if (out_error) {
      *out_error = FormatWin32Error(("CreateFileW(" + port + ")").c_str(),
                                    ::GetLastError());
    }
    return INVALID_HANDLE_VALUE;
  }

  DCB dcb{};
  dcb.DCBlength = sizeof(DCB);
  if (!::GetCommState(h, &dcb)) {
    if (out_error) *out_error = FormatWin32Error("GetCommState", ::GetLastError());
    ::CloseHandle(h);
    return INVALID_HANDLE_VALUE;
  }

  dcb.BaudRate = static_cast<DWORD>(baud_rate > 0 ? baud_rate : 9600);
  dcb.ByteSize =
      static_cast<BYTE>((data_bits >= 5 && data_bits <= 8) ? data_bits : 8);
  if (parity == "even" || parity == "EVEN") {
    dcb.Parity = EVENPARITY;
    dcb.fParity = TRUE;
  } else if (parity == "odd" || parity == "ODD") {
    dcb.Parity = ODDPARITY;
    dcb.fParity = TRUE;
  } else {
    dcb.Parity = NOPARITY;
    dcb.fParity = FALSE;
  }
  dcb.StopBits = (stop_bits == 2) ? TWOSTOPBITS : ONESTOPBIT;
  dcb.fBinary = TRUE;
  if (preserve_modem_lines) {
    // Avoid toggling DTR/RTS lines for weighing scales so microcontrollers and
    // scale bridges do not reboot or drop tare state (F-12).
    dcb.fDtrControl = DTR_CONTROL_DISABLE;
    dcb.fRtsControl = RTS_CONTROL_DISABLE;
  } else {
    dcb.fDtrControl = DTR_CONTROL_ENABLE;
    dcb.fRtsControl = RTS_CONTROL_ENABLE;
  }

  if (!::SetCommState(h, &dcb)) {
    if (out_error) *out_error = FormatWin32Error("SetCommState", ::GetLastError());
    ::CloseHandle(h);
    return INVALID_HANDLE_VALUE;
  }

  COMMTIMEOUTS timeouts{};
  timeouts.ReadIntervalTimeout = 60;
  timeouts.ReadTotalTimeoutMultiplier = 5;
  timeouts.ReadTotalTimeoutConstant =
      static_cast<DWORD>(std::clamp(read_timeout_ms, 100, 5000));
  timeouts.WriteTotalTimeoutMultiplier = 5;
  timeouts.WriteTotalTimeoutConstant = 1500;

  if (!::SetCommTimeouts(h, &timeouts)) {
    if (out_error) {
      *out_error = FormatWin32Error("SetCommTimeouts", ::GetLastError());
    }
    ::CloseHandle(h);
    return INVALID_HANDLE_VALUE;
  }

  return h;
}

bool EnsurePersistentScaleHandleLocked(
    PosHardwareChannel::ChannelState* state, const std::string& port,
    int baud_rate, int data_bits, const std::string& parity, int stop_bits,
    int timeout_ms, std::string* out_error) {
  const bool same_config = state->scale_handle != INVALID_HANDLE_VALUE &&
                           state->scale_port == port &&
                           state->scale_baud == baud_rate &&
                           state->scale_data_bits == data_bits &&
                           state->scale_parity == parity &&
                           state->scale_stop_bits == stop_bits;
  if (same_config) {
    return true;
  }
  state->CloseScaleHandleLocked();
  HANDLE h = OpenConfiguredSerialPort(port, baud_rate, data_bits, parity,
                                      stop_bits, timeout_ms, true, out_error);
  if (h == INVALID_HANDLE_VALUE) {
    return false;
  }
  state->scale_handle = h;
  state->scale_port = port;
  state->scale_baud = baud_rate;
  state->scale_data_bits = data_bits;
  state->scale_parity = parity;
  state->scale_stop_bits = stop_bits;
  return true;
}

bool ReadPersistentSerialWeightLine(
    const std::shared_ptr<PosHardwareChannel::ChannelState>& state,
    const std::string& port, int baud_rate, int data_bits,
    const std::string& parity, int stop_bits, const std::string& command,
    int timeout_ms, std::string* out_line, std::string* out_error) {
  std::lock_guard<std::mutex> lock(state->scale_mutex);
  if (!EnsurePersistentScaleHandleLocked(state.get(), port, baud_rate,
                                         data_bits, parity, stop_bits,
                                         timeout_ms, out_error)) {
    return false;
  }

  HANDLE h = state->scale_handle;

  // Update read timeout on the already-open handle without reopening or pulsing
  // DTR/RTS lines (F-12).
  COMMTIMEOUTS timeouts{};
  timeouts.ReadIntervalTimeout = 60;
  timeouts.ReadTotalTimeoutMultiplier = 5;
  timeouts.ReadTotalTimeoutConstant =
      static_cast<DWORD>(std::clamp(timeout_ms, 100, 5000));
  timeouts.WriteTotalTimeoutMultiplier = 5;
  timeouts.WriteTotalTimeoutConstant = 1500;
  ::SetCommTimeouts(h, &timeouts);

  if (!command.empty()) {
    // Discard stale unread frames only before sending an explicit poll request.
    ::PurgeComm(h, PURGE_RXCLEAR);
    DWORD written = 0;
    if (!::WriteFile(h, command.data(), static_cast<DWORD>(command.size()),
                     &written, nullptr)) {
      if (out_error) *out_error = FormatWin32Error("WriteFile", ::GetLastError());
      state->CloseScaleHandleLocked();
      return false;
    }
  }

  std::string accumulated;
  accumulated.reserve(256);
  char chunk[128] = {};
  for (int attempt = 0; attempt < 3; ++attempt) {
    DWORD read_bytes = 0;
    const BOOL ok =
        ::ReadFile(h, chunk, static_cast<DWORD>(sizeof(chunk)), &read_bytes,
                   nullptr);
    if (!ok) {
      if (out_error) *out_error = FormatWin32Error("ReadFile", ::GetLastError());
      state->CloseScaleHandleLocked();
      return false;
    }
    if (read_bytes > 0) {
      accumulated.append(chunk, static_cast<size_t>(read_bytes));
      if (accumulated.find('\n') != std::string::npos ||
          accumulated.find('\r') != std::string::npos ||
          accumulated.size() >= 256) {
        break;
      }
    } else if (!accumulated.empty()) {
      break;
    }
  }

  if (out_line) *out_line = accumulated;
  return true;
}

bool WriteSerialRawBytes(const std::string& port,
                         const std::vector<uint8_t>& bytes, int baud_rate,
                         int data_bits, const std::string& parity,
                         int stop_bits, std::string* out_error) {
  if (bytes.empty()) {
    if (out_error) *out_error = "Serial byte payload is empty.";
    return false;
  }
  HANDLE h = OpenConfiguredSerialPort(port, baud_rate, data_bits, parity,
                                      stop_bits, 1000, false, out_error);
  if (h == INVALID_HANDLE_VALUE) {
    return false;
  }

  size_t offset = 0;
  bool ok = true;
  while (offset < bytes.size()) {
    const DWORD chunk_len =
        static_cast<DWORD>(std::min<size_t>(bytes.size() - offset, 4096));
    DWORD written = 0;
    if (!::WriteFile(h, bytes.data() + offset, chunk_len, &written, nullptr) ||
        written == 0) {
      if (out_error) *out_error = FormatWin32Error("WriteFile", ::GetLastError());
      ok = false;
      break;
    }
    offset += static_cast<size_t>(written);
  }
  if (ok) {
    ::FlushFileBuffers(h);
  }
  ::CloseHandle(h);
  return ok;
}

bool ReadAutoStartEnabled() {
  HKEY key = nullptr;
  if (::RegOpenKeyExW(HKEY_CURRENT_USER, kAutoStartRegSubKey, 0, KEY_READ,
                      &key) != ERROR_SUCCESS) {
    return false;
  }
  DWORD reg_type = 0;
  DWORD byte_size = 0;
  const LONG st = ::RegQueryValueExW(key, kAutoStartValueName, nullptr,
                                     &reg_type, nullptr, &byte_size);
  ::RegCloseKey(key);
  return st == ERROR_SUCCESS &&
         (reg_type == REG_SZ || reg_type == REG_EXPAND_SZ) &&
         byte_size > sizeof(wchar_t);
}

bool WriteAutoStartEnabled(bool enabled, std::string* out_error) {
  HKEY key = nullptr;
  const LONG open_st = ::RegCreateKeyExW(
      HKEY_CURRENT_USER, kAutoStartRegSubKey, 0, nullptr,
      REG_OPTION_NON_VOLATILE, KEY_WRITE, nullptr, &key, nullptr);
  if (open_st != ERROR_SUCCESS) {
    if (out_error) {
      *out_error = FormatWin32Error("RegCreateKeyExW",
                                    static_cast<DWORD>(open_st));
    }
    return false;
  }

  bool ok = false;
  if (enabled) {
    std::wstring exe_path(MAX_PATH, L'\0');
    while (true) {
      const DWORD copied = ::GetModuleFileNameW(
          nullptr, exe_path.data(), static_cast<DWORD>(exe_path.size()));
      if (copied == 0) {
        if (out_error) {
          *out_error = FormatWin32Error("GetModuleFileNameW", ::GetLastError());
        }
        break;
      }
      if (copied < static_cast<DWORD>(exe_path.size())) {
        exe_path.resize(static_cast<size_t>(copied));
        const std::wstring quoted = L"\"" + exe_path + L"\"";
        const DWORD byte_len =
            static_cast<DWORD>((quoted.size() + 1) * sizeof(wchar_t));
        const LONG set_st = ::RegSetValueExW(
            key, kAutoStartValueName, 0, REG_SZ,
            reinterpret_cast<const BYTE*>(quoted.c_str()), byte_len);
        if (set_st != ERROR_SUCCESS) {
          if (out_error) {
            *out_error = FormatWin32Error("RegSetValueExW",
                                          static_cast<DWORD>(set_st));
          }
        } else {
          ok = true;
        }
        break;
      }
      if (exe_path.size() >= 32768) {
        if (out_error) {
          *out_error = "Executable path exceeds Windows maximum path length.";
        }
        break;
      }
      exe_path.resize(exe_path.size() * 2, L'\0');
    }
  } else {
    const LONG del_st = ::RegDeleteValueW(key, kAutoStartValueName);
    if (del_st == ERROR_SUCCESS || del_st == ERROR_FILE_NOT_FOUND) {
      ok = true;
    } else if (out_error) {
      *out_error =
          FormatWin32Error("RegDeleteValueW", static_cast<DWORD>(del_st));
    }
  }

  ::RegCloseKey(key);
  return ok;
}

BOOL CALLBACK MonitorEnumProc(HMONITOR h_monitor, HDC, LPRECT, LPARAM dw_data) {
  auto* list = reinterpret_cast<flutter::EncodableList*>(dw_data);
  if (!list) return FALSE;

  MONITORINFOEXW mi{};
  mi.cbSize = sizeof(MONITORINFOEXW);
  if (!::GetMonitorInfoW(h_monitor, &mi)) {
    return TRUE;
  }

  const bool is_primary = (mi.dwFlags & MONITORINFOF_PRIMARY) != 0;
  const std::string device_name = Utf8FromUtf16(mi.szDevice);
  const int32_t left = static_cast<int32_t>(mi.rcMonitor.left);
  const int32_t top = static_cast<int32_t>(mi.rcMonitor.top);
  const int32_t right = static_cast<int32_t>(mi.rcMonitor.right);
  const int32_t bottom = static_cast<int32_t>(mi.rcMonitor.bottom);
  const int32_t width = right - left;
  const int32_t height = bottom - top;

  const int32_t work_left = static_cast<int32_t>(mi.rcWork.left);
  const int32_t work_top = static_cast<int32_t>(mi.rcWork.top);
  const int32_t work_width =
      static_cast<int32_t>(mi.rcWork.right - mi.rcWork.left);
  const int32_t work_height =
      static_cast<int32_t>(mi.rcWork.bottom - mi.rcWork.top);

  const std::string detail =
      std::string(is_primary ? "Primary POS Display"
                             : "Secondary Customer Display") +
      " - " + std::to_string(width) + "x" + std::to_string(height);

  flutter::EncodableMap entry;
  entry[flutter::EncodableValue("id")] = flutter::EncodableValue(device_name);
  entry[flutter::EncodableValue("name")] = flutter::EncodableValue(device_name);
  entry[flutter::EncodableValue("isPrimary")] =
      flutter::EncodableValue(is_primary);
  entry[flutter::EncodableValue("connected")] =
      flutter::EncodableValue(!is_primary);
  entry[flutter::EncodableValue("detail")] = flutter::EncodableValue(detail);
  entry[flutter::EncodableValue("left")] = flutter::EncodableValue(left);
  entry[flutter::EncodableValue("top")] = flutter::EncodableValue(top);
  entry[flutter::EncodableValue("right")] = flutter::EncodableValue(right);
  entry[flutter::EncodableValue("bottom")] = flutter::EncodableValue(bottom);
  entry[flutter::EncodableValue("width")] = flutter::EncodableValue(width);
  entry[flutter::EncodableValue("height")] = flutter::EncodableValue(height);
  entry[flutter::EncodableValue("workLeft")] =
      flutter::EncodableValue(work_left);
  entry[flutter::EncodableValue("workTop")] = flutter::EncodableValue(work_top);
  entry[flutter::EncodableValue("workWidth")] =
      flutter::EncodableValue(work_width);
  entry[flutter::EncodableValue("workHeight")] =
      flutter::EncodableValue(work_height);

  list->push_back(flutter::EncodableValue(std::move(entry)));
  return TRUE;
}

flutter::EncodableList EnumerateDisplays() {
  flutter::EncodableList list;
  ::EnumDisplayMonitors(nullptr, nullptr, MonitorEnumProc,
                        reinterpret_cast<LPARAM>(&list));
  return list;
}

struct SecondaryMonitorSearch {
  bool found = false;
  RECT rect{};
};

BOOL CALLBACK SecondaryMonitorEnumProc(HMONITOR h_monitor, HDC, LPRECT,
                                       LPARAM dw_data) {
  auto* search = reinterpret_cast<SecondaryMonitorSearch*>(dw_data);
  if (!search) return FALSE;
  MONITORINFOEXW mi{};
  mi.cbSize = sizeof(MONITORINFOEXW);
  if (!::GetMonitorInfoW(h_monitor, &mi)) {
    return TRUE;
  }
  // Strictly select a NON-primary monitor so CFD NEVER hijacks monitor #1 (F-34).
  if ((mi.dwFlags & MONITORINFOF_PRIMARY) == 0) {
    search->found = true;
    search->rect = mi.rcMonitor;
    return FALSE;
  }
  return TRUE;
}

bool FindSecondaryMonitorRect(RECT* out_rect) {
  SecondaryMonitorSearch search{};
  ::EnumDisplayMonitors(nullptr, nullptr, SecondaryMonitorEnumProc,
                        reinterpret_cast<LPARAM>(&search));
  if (!search.found) return false;
  if (out_rect) *out_rect = search.rect;
  return true;
}

flutter::EncodableList EnumerateHidKeyboardScanners() {
  flutter::EncodableList list;
  UINT num_devices = 0;
  if (::GetRawInputDeviceList(nullptr, &num_devices,
                              sizeof(RAWINPUTDEVICELIST)) != 0 ||
      num_devices == 0) {
    return list;
  }

  std::vector<RAWINPUTDEVICELIST> devices(num_devices);
  const UINT fetched = ::GetRawInputDeviceList(
      devices.data(), &num_devices, sizeof(RAWINPUTDEVICELIST));
  if (fetched == static_cast<UINT>(-1)) {
    return list;
  }

  int kb_index = 0;
  for (UINT i = 0; i < fetched; ++i) {
    if (devices[i].dwType != RIM_TYPEKEYBOARD) continue;
    UINT name_chars = 0;
    ::GetRawInputDeviceInfoW(devices[i].hDevice, RIDI_DEVICENAME, nullptr,
                             &name_chars);
    if (name_chars == 0) continue;
    std::wstring dev_path(static_cast<size_t>(name_chars), L'\0');
    if (::GetRawInputDeviceInfoW(devices[i].hDevice, RIDI_DEVICENAME,
                                 dev_path.data(),
                                 &name_chars) == static_cast<UINT>(-1)) {
      continue;
    }
    const std::wstring lower = ToLowerW(dev_path);
    // Filter for USB / HID external keyboards / barcode wedges (skip RDP/PS2).
    if (lower.find(L"hid#vid_") == std::wstring::npos &&
        lower.find(L"barcode") == std::wstring::npos &&
        lower.find(L"scanner") == std::wstring::npos) {
      continue;
    }
    ++kb_index;
    const std::string id_utf8 = Utf8FromUtf16(dev_path.c_str());
    flutter::EncodableMap entry;
    entry[flutter::EncodableValue("name")] = flutter::EncodableValue(
        "USB HID Scanner / Keyboard #" + std::to_string(kb_index));
    entry[flutter::EncodableValue("id")] = flutter::EncodableValue(id_utf8);
    entry[flutter::EncodableValue("detail")] =
        flutter::EncodableValue("Windows Raw HID Keyboard Wedge");
    entry[flutter::EncodableValue("connected")] = flutter::EncodableValue(true);
    list.push_back(flutter::EncodableValue(std::move(entry)));
  }

  return list;
}

void WriteLe16(std::vector<uint8_t>* buf, uint16_t v) {
  buf->push_back(static_cast<uint8_t>(v & 0xFF));
  buf->push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
}

void WriteLe32(std::vector<uint8_t>* buf, uint32_t v) {
  buf->push_back(static_cast<uint8_t>(v & 0xFF));
  buf->push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
  buf->push_back(static_cast<uint8_t>((v >> 16) & 0xFF));
  buf->push_back(static_cast<uint8_t>((v >> 24) & 0xFF));
}

// Synthesizes a 22050 Hz 16-bit mono PCM WAV buffer and plays it asynchronously
// through WinMM PlaySoundW — honoring the POS volume setting and avoiding
// unbounded detached ::Beep threads (F-56).
void PlayWaveformNotes(const std::vector<std::pair<double, int>>& notes,
                       double volume) {
  constexpr uint32_t kSampleRate = 22050;
  const double clamped_vol = std::clamp(volume, 0.05, 1.0);

  size_t total_samples = 0;
  for (const auto& note : notes) {
    const int dur_ms = std::clamp(note.second, 15, 1200);
    total_samples +=
        static_cast<size_t>((kSampleRate * static_cast<uint32_t>(dur_ms)) / 1000);
  }
  if (total_samples == 0) return;

  const uint32_t data_bytes = static_cast<uint32_t>(total_samples * 2);
  std::vector<uint8_t> wav;
  wav.reserve(44 + data_bytes);

  // RIFF header
  wav.insert(wav.end(), {'R', 'I', 'F', 'F'});
  WriteLe32(&wav, 36 + data_bytes);
  wav.insert(wav.end(), {'W', 'A', 'V', 'E'});

  // fmt chunk
  wav.insert(wav.end(), {'f', 'm', 't', ' '});
  WriteLe32(&wav, 16);
  WriteLe16(&wav, 1);  // PCM
  WriteLe16(&wav, 1);  // Mono
  WriteLe32(&wav, kSampleRate);
  WriteLe32(&wav, kSampleRate * 2);
  WriteLe16(&wav, 2);   // Block align
  WriteLe16(&wav, 16);  // Bits per sample

  // data chunk
  wav.insert(wav.end(), {'d', 'a', 't', 'a'});
  WriteLe32(&wav, data_bytes);

  for (const auto& note : notes) {
    const double freq = std::clamp(note.first, 60.0, 12000.0);
    const int dur_ms = std::clamp(note.second, 15, 1200);
    const size_t count =
        static_cast<size_t>((kSampleRate * static_cast<uint32_t>(dur_ms)) / 1000);
    for (size_t i = 0; i < count; ++i) {
      double env = 1.0;
      if (i < 110) {
        env = static_cast<double>(i) / 110.0;
      } else if (i + 180 > count) {
        env = static_cast<double>(count - i) / 180.0;
      }
      const double phase =
          2.0 * kPi * freq * static_cast<double>(i) / static_cast<double>(kSampleRate);
      const double sample = std::sin(phase) * env * clamped_vol * 20000.0;
      const int clamped =
          std::clamp(static_cast<int>(sample), -32767, 32767);
      WriteLe16(&wav, static_cast<uint16_t>(static_cast<int16_t>(clamped)));
    }
  }

  std::lock_guard<std::mutex> lock(g_audio_mutex);
  ::PlaySoundW(nullptr, nullptr, 0);
  g_active_wav_buffer = std::move(wav);
  ::PlaySoundW(reinterpret_cast<LPCWSTR>(g_active_wav_buffer.data()), nullptr,
               SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
}

void PlayBeepWaveform(int freq_hz, int duration_ms, double volume) {
  PlayWaveformNotes(
      {{static_cast<double>(std::clamp(freq_hz, 60, 12000)),
        std::clamp(duration_ms, 15, 1500)}},
      volume);
}

void PlayEffectWaveform(const std::string& effect, double volume) {
  std::vector<std::pair<double, int>> notes;
  if (effect == "scanBeep") {
    notes = {{1760.0, 65}, {2093.0, 65}};
  } else if (effect == "cartAdd") {
    notes = {{784.0, 50}, {1046.5, 65}};
  } else if (effect == "paymentSuccess") {
    notes = {{523.25, 85}, {659.25, 85}, {783.99, 95}, {1046.5, 150}};
  } else if (effect == "newOrderChime") {
    notes = {{880.0, 110}, {1174.66, 150}, {880.0, 110}, {1318.5, 180}};
  } else if (effect == "errorBuzz") {
    notes = {{260.0, 110}, {190.0, 145}};
  } else {
    notes = {{960.0, 55}};
  }
  PlayWaveformNotes(notes, volume);
}

bool LaunchVerifiedInstaller(const std::string& raw_path, bool silent,
                             std::string* out_error) {
  if (raw_path.empty()) {
    if (out_error) *out_error = "Installer path is empty.";
    return false;
  }
  const std::wstring wpath = Utf16FromUtf8(raw_path);
  const std::wstring lower = ToLowerW(wpath);
  if (lower.size() < 5 || lower.rfind(L".exe") != lower.size() - 4) {
    if (out_error) *out_error = "Installer must be a Windows .exe binary.";
    return false;
  }
  const DWORD attrs = ::GetFileAttributesW(wpath.c_str());
  if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_DIRECTORY)) {
    if (out_error) *out_error = "Installer file does not exist on disk.";
    return false;
  }

  SHELLEXECUTEINFOW sei{};
  sei.cbSize = sizeof(SHELLEXECUTEINFOW);
  sei.fMask = SEE_MASK_NOASYNC;
  sei.lpVerb = L"open";
  sei.lpFile = wpath.c_str();
  sei.lpParameters =
      silent ? L"/SILENT /CLOSEAPPLICATIONS /RESTARTAPPLICATIONS"
             : L"/CLOSEAPPLICATIONS /RESTARTAPPLICATIONS";
  sei.nShow = SW_SHOWNORMAL;

  if (!::ShellExecuteExW(&sei)) {
    if (out_error) {
      *out_error = FormatWin32Error("ShellExecuteExW", ::GetLastError());
    }
    return false;
  }
  return true;
}

PosHardwareChannel::CfdSnapshot ParseCfdSnapshot(
    const flutter::EncodableMap* args) {
  const flutter::EncodableMap* payload = args;
  if (args) {
    if (const auto* nested = LookupArg(args, "payload")) {
      if (const auto* nested_map = std::get_if<flutter::EncodableMap>(nested)) {
        payload = nested_map;
      }
    }
  }

  PosHardwareChannel::CfdSnapshot snap;
  if (!payload) return snap;

  snap.store_name =
      Utf16FromUtf8(GetStringArg(payload, "storeName", "SelfX Retail"));
  snap.store_tagline = Utf16FromUtf8(
      GetStringArg(payload, "storeTagline", "Customer Display Terminal"));
  snap.customer_name = Utf16FromUtf8(GetStringArg(payload, "customerName", ""));
  snap.status = Utf16FromUtf8(GetStringArg(payload, "status", "idle"));
  snap.payment_method =
      Utf16FromUtf8(GetStringArg(payload, "paymentMethod", ""));
  snap.invoice_number =
      Utf16FromUtf8(GetStringArg(payload, "invoiceNumber", ""));
  snap.qr_string = Utf16FromUtf8(GetStringArg(payload, "qrString", ""));
  snap.qr_provider = Utf16FromUtf8(GetStringArg(payload, "qrProvider", ""));
  snap.subtotal_paise = GetInt64Arg(payload, "subtotalPaise", 0);
  snap.tax_paise = GetInt64Arg(payload, "taxPaise", 0);
  snap.discount_paise = GetInt64Arg(payload, "discountPaise", 0);
  snap.tip_paise = GetInt64Arg(payload, "tipPaise", 0);
  snap.total_paise = GetInt64Arg(payload, "totalPaise", 0);
  snap.change_due_paise = GetInt64Arg(payload, "changeDuePaise", 0);

  if (const auto* items_val = LookupArg(payload, "items")) {
    if (const auto* items_list =
            std::get_if<flutter::EncodableList>(items_val)) {
      snap.items.reserve(items_list->size());
      for (const auto& item_val : *items_list) {
        const auto* item_map = std::get_if<flutter::EncodableMap>(&item_val);
        if (!item_map) continue;
        PosHardwareChannel::CfdLine line;
        line.name = Utf16FromUtf8(GetStringArg(item_map, "name", "Item"));
        line.qty_label = FormatQtyLabel(GetDoubleArg(item_map, "qty", 1.0));
        line.line_total_label =
            FormatRupeesFromPaise(GetInt64Arg(item_map, "lineTotalPaise", 0));
        snap.items.push_back(std::move(line));
      }
    }
  }
  return snap;
}

bool EnsureCfdWindowClassRegistered() {
  static bool registered = false;
  if (registered) return true;
  WNDCLASSW wc{};
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = PosHardwareChannel::CfdWindowProc;
  wc.hInstance = ::GetModuleHandleW(nullptr);
  wc.hCursor = ::LoadCursorW(nullptr, IDC_ARROW);
  wc.hbrBackground = nullptr;
  wc.lpszClassName = kCfdWindowClassName;
  if (::RegisterClassW(&wc) != 0 ||
      ::GetLastError() == ERROR_CLASS_ALREADY_EXISTS) {
    registered = true;
  }
  return registered;
}

}  // namespace

PosHardwareChannel::PosHardwareChannel(HWND hwnd,
                                       flutter::BinaryMessenger* messenger)
    : state_(std::make_shared<ChannelState>()) {
  state_->hwnd = hwnd;

  method_channel_ =
      std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
          messenger, kMethodChannelName,
          &flutter::StandardMethodCodec::GetInstance());

  method_channel_->SetMethodCallHandler(
      [this](const flutter::MethodCall<flutter::EncodableValue>& call,
             std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>>
                 result) { HandleMethodCall(call, std::move(result)); });

  event_channel_ =
      std::make_unique<flutter::EventChannel<flutter::EncodableValue>>(
          messenger, kEventChannelName,
          &flutter::StandardMethodCodec::GetInstance());

  auto handler =
      std::make_unique<flutter::StreamHandlerFunctions<flutter::EncodableValue>>(
          [this](const flutter::EncodableValue* /*arguments*/,
                 std::unique_ptr<flutter::EventSink<flutter::EncodableValue>>&&
                     events)
              -> std::unique_ptr<
                  flutter::StreamHandlerError<flutter::EncodableValue>> {
            std::lock_guard<std::mutex> lock(event_sink_mutex_);
            event_sink_ = std::move(events);
            return nullptr;
          },
          [this](const flutter::EncodableValue* /*arguments*/)
              -> std::unique_ptr<
                  flutter::StreamHandlerError<flutter::EncodableValue>> {
            std::lock_guard<std::mutex> lock(event_sink_mutex_);
            event_sink_.reset();
            return nullptr;
          });
  event_channel_->SetStreamHandler(std::move(handler));

  if (hwnd != nullptr) {
    DEV_BROADCAST_DEVICEINTERFACE_W filter{};
    filter.dbcc_size = sizeof(DEV_BROADCAST_DEVICEINTERFACE_W);
    filter.dbcc_devicetype = DBT_DEVTYP_DEVICEINTERFACE;
    filter.dbcc_classguid = kGuidDevInterfaceUsbDevice;
    device_notify_handle_ = ::RegisterDeviceNotificationW(
        hwnd, &filter,
        DEVICE_NOTIFY_WINDOW_HANDLE | DEVICE_NOTIFY_ALL_INTERFACE_CLASSES);
  }
}

PosHardwareChannel::~PosHardwareChannel() {
  state_->alive.store(false);
  state_->CloseScaleHandle();
  DestroySecondaryCfdWindow();

  {
    std::lock_guard<std::mutex> audio_lock(g_audio_mutex);
    ::PlaySoundW(nullptr, nullptr, 0);
    g_active_wav_buffer.clear();
  }

  if (device_notify_handle_ != nullptr) {
    ::UnregisterDeviceNotification(device_notify_handle_);
    device_notify_handle_ = nullptr;
  }

  // Drain any queued kWmHardwareCallback messages for this window so heap
  // callbacks are cleanly freed on teardown (F-25).
  if (state_->hwnd != nullptr) {
    MSG pending{};
    while (::PeekMessageW(&pending, state_->hwnd, kWmHardwareCallback,
                          kWmHardwareCallback, PM_REMOVE)) {
      if (pending.lParam != 0) {
        auto* fn = reinterpret_cast<std::function<void()>*>(pending.lParam);
        delete fn;
      }
    }
  }

  {
    std::lock_guard<std::mutex> lock(event_sink_mutex_);
    event_sink_.reset();
  }
  if (method_channel_) {
    method_channel_->SetMethodCallHandler(nullptr);
    method_channel_.reset();
  }
  if (event_channel_) {
    event_channel_->SetStreamHandler(nullptr);
    event_channel_.reset();
  }
}

// static
void PosHardwareChannel::DispatchToUiThread(
    std::weak_ptr<ChannelState> weak_state, std::function<void()> callback) {
  auto state = weak_state.lock();
  if (!state || state->hwnd == nullptr || !state->alive.load()) {
    return;
  }
  auto* fn = new std::function<void()>(std::move(callback));
  if (!::PostMessageW(state->hwnd, kWmHardwareCallback, 0,
                      reinterpret_cast<LPARAM>(fn))) {
    delete fn;
  }
}

// static
void PosHardwareChannel::HandleCallbackMessage(LPARAM lparam) {
  if (lparam == 0) return;
  auto* fn = reinterpret_cast<std::function<void()>*>(lparam);
  (*fn)();
  delete fn;
}

void PosHardwareChannel::HandleDeviceChange(WPARAM wparam) {
  switch (wparam) {
    case DBT_DEVICEARRIVAL:
      EmitHardwareEvent("attached");
      break;
    case DBT_DEVICEREMOVECOMPLETE:
      EmitHardwareEvent("detached");
      break;
    case DBT_DEVNODES_CHANGED:
      EmitHardwareEvent("changed");
      break;
    default:
      break;
  }
}

void PosHardwareChannel::EmitHardwareEvent(const char* event_name) {
  std::lock_guard<std::mutex> lock(event_sink_mutex_);
  if (!event_sink_) return;
  const auto now_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                          std::chrono::system_clock::now().time_since_epoch())
                          .count();
  flutter::EncodableMap payload;
  payload[flutter::EncodableValue("type")] =
      flutter::EncodableValue("hardware_changed");
  payload[flutter::EncodableValue("event")] =
      flutter::EncodableValue(std::string(event_name));
  payload[flutter::EncodableValue("platform")] =
      flutter::EncodableValue("windows");
  payload[flutter::EncodableValue("timestampMs")] =
      flutter::EncodableValue(static_cast<int64_t>(now_ms));
  event_sink_->Success(flutter::EncodableValue(std::move(payload)));
}

bool PosHardwareChannel::ShowSecondaryCfdWindow(const CfdSnapshot& snapshot) {
  RECT secondary_rect{};
  if (!FindSecondaryMonitorRect(&secondary_rect)) {
    DestroySecondaryCfdWindow();
    return false;
  }

  cfd_snapshot_ = snapshot;
  const int width = static_cast<int>(secondary_rect.right - secondary_rect.left);
  const int height = static_cast<int>(secondary_rect.bottom - secondary_rect.top);

  if (cfd_hwnd_ == nullptr || !::IsWindow(cfd_hwnd_)) {
    if (!EnsureCfdWindowClassRegistered()) {
      return false;
    }
    cfd_hwnd_ = ::CreateWindowExW(
        WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
        kCfdWindowClassName,
        L"SelfX POS Customer Display",
        WS_POPUP,
        secondary_rect.left,
        secondary_rect.top,
        width,
        height,
        nullptr,
        nullptr,
        ::GetModuleHandleW(nullptr),
        this);
    if (cfd_hwnd_ == nullptr) {
      return false;
    }
  } else {
    ::SetWindowPos(cfd_hwnd_, HWND_TOP, secondary_rect.left, secondary_rect.top,
                   width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
  }

  ::ShowWindow(cfd_hwnd_, SW_SHOWNOACTIVATE);
  ::InvalidateRect(cfd_hwnd_, nullptr, TRUE);
  ::UpdateWindow(cfd_hwnd_);
  return true;
}

void PosHardwareChannel::DestroySecondaryCfdWindow() {
  if (cfd_hwnd_ != nullptr) {
    HWND to_destroy = cfd_hwnd_;
    cfd_hwnd_ = nullptr;
    ::SetWindowLongPtrW(to_destroy, GWLP_USERDATA, 0);
    if (::IsWindow(to_destroy)) {
      ::DestroyWindow(to_destroy);
    }
  }
}

// static
LRESULT CALLBACK PosHardwareChannel::CfdWindowProc(HWND hwnd, UINT message,
                                                   WPARAM wparam,
                                                   LPARAM lparam) noexcept {
  if (message == WM_NCCREATE) {
    auto* cs = reinterpret_cast<CREATESTRUCTW*>(lparam);
    if (cs != nullptr) {
      ::SetWindowLongPtrW(hwnd, GWLP_USERDATA,
                          reinterpret_cast<LONG_PTR>(cs->lpCreateParams));
    }
    return TRUE;
  }

  auto* self = reinterpret_cast<PosHardwareChannel*>(
      ::GetWindowLongPtrW(hwnd, GWLP_USERDATA));

  switch (message) {
    case WM_ERASEBKGND:
      return 1;
    case WM_PAINT:
      if (self != nullptr) {
        PaintCfdWindow(hwnd, self->cfd_snapshot_);
        return 0;
      }
      break;
    case WM_MOUSEACTIVATE:
      return MA_NOACTIVATE;
    case WM_NCDESTROY:
      ::SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
      if (self != nullptr && self->cfd_hwnd_ == hwnd) {
        self->cfd_hwnd_ = nullptr;
      }
      break;
  }
  return ::DefWindowProcW(hwnd, message, wparam, lparam);
}

// static
void PosHardwareChannel::PaintCfdWindow(HWND hwnd,
                                        const CfdSnapshot& snapshot) {
  PAINTSTRUCT ps{};
  HDC hdc = ::BeginPaint(hwnd, &ps);
  if (!hdc) return;

  RECT rc{};
  ::GetClientRect(hwnd, &rc);
  const int w = std::max<int>(1, static_cast<int>(rc.right - rc.left));
  const int h = std::max<int>(1, static_cast<int>(rc.bottom - rc.top));

  HDC mem_dc = ::CreateCompatibleDC(hdc);
  HBITMAP mem_bmp = ::CreateCompatibleBitmap(hdc, w, h);
  HGDIOBJ old_bmp = ::SelectObject(mem_dc, mem_bmp);

  // Palette (matches SelfX POS dark slate & violet brand identity)
  HBRUSH bg_brush = ::CreateSolidBrush(RGB(15, 23, 42));        // #0F172A
  HBRUSH header_brush = ::CreateSolidBrush(RGB(91, 60, 245));   // #5B3CF5
  HBRUSH card_brush = ::CreateSolidBrush(RGB(30, 41, 59));      // #1E293B
  HBRUSH accent_brush = ::CreateSolidBrush(RGB(16, 185, 129));  // #10B981

  ::FillRect(mem_dc, &rc, bg_brush);

  const int header_h = std::clamp(h / 7, 78, 120);
  RECT header_rc = {0, 0, w, header_h};
  ::FillRect(mem_dc, &header_rc, header_brush);

  ::SetBkMode(mem_dc, TRANSPARENT);

  HFONT title_font = ::CreateFontW(
      -34, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
      OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
      DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
  HFONT subtitle_font = ::CreateFontW(
      -18, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
      OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
      DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
  HFONT body_font = ::CreateFontW(
      -22, 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
      OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
      DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
  HFONT total_font = ::CreateFontW(
      -52, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
      OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
      DEFAULT_PITCH | FF_SWISS, L"Segoe UI");

  HGDIOBJ old_font = ::SelectObject(mem_dc, title_font);
  ::SetTextColor(mem_dc, RGB(255, 255, 255));
  RECT store_rc = {36, 14, w - 280, header_h / 2 + 12};
  ::DrawTextW(mem_dc, snapshot.store_name.c_str(), -1, &store_rc,
              DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);

  ::SelectObject(mem_dc, subtitle_font);
  ::SetTextColor(mem_dc, RGB(224, 231, 255));
  RECT tag_rc = {36, header_h / 2 + 6, w - 280, header_h - 10};
  ::DrawTextW(mem_dc, snapshot.store_tagline.c_str(), -1, &tag_rc,
              DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);

  // Status badge on header right
  std::wstring status_label = L"WELCOME";
  if (snapshot.status == L"scanning") {
    status_label = L"SCANNING";
  } else if (snapshot.status == L"payment") {
    status_label = L"AWAITING PAYMENT";
  } else if (snapshot.status == L"completed") {
    status_label = L"THANK YOU - PAID";
  }
  RECT status_rc = {w - 270, 20, w - 36, header_h - 20};
  ::SetTextColor(mem_dc, RGB(255, 255, 255));
  ::DrawTextW(mem_dc, status_label.c_str(), -1, &status_rc,
              DT_RIGHT | DT_VCENTER | DT_SINGLELINE);

  const int pad = 32;
  const int body_top = header_h + pad;
  const int body_bottom = h - pad;
  const int split_x = (w * 60) / 100;

  if (snapshot.items.empty() && snapshot.status == L"idle") {
    // Clean idle welcome screen
    RECT card_rc = {pad, body_top, w - pad, body_bottom};
    ::FillRect(mem_dc, &card_rc, card_brush);
    ::SelectObject(mem_dc, total_font);
    ::SetTextColor(mem_dc, RGB(248, 250, 252));
    RECT welcome_rc = {pad + 32, body_top + (body_bottom - body_top) / 3,
                       w - pad - 32,
                       body_top + (body_bottom - body_top) / 3 + 76};
    ::DrawTextW(mem_dc, L"Welcome!", -1, &welcome_rc,
                DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    ::SelectObject(mem_dc, body_font);
    ::SetTextColor(mem_dc, RGB(148, 163, 184));
    RECT hint_rc = {pad + 32, welcome_rc.bottom + 12, w - pad - 32,
                    welcome_rc.bottom + 64};
    ::DrawTextW(mem_dc, L"Your items and total will appear here as they are scanned.",
                -1, &hint_rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
  } else {
    // Left pane: itemized cart
    RECT left_rc = {pad, body_top, split_x - pad / 2, body_bottom};
    ::FillRect(mem_dc, &left_rc, card_brush);

    ::SelectObject(mem_dc, subtitle_font);
    ::SetTextColor(mem_dc, RGB(148, 163, 184));
    RECT col_hdr = {left_rc.left + 24, left_rc.top + 18, left_rc.right - 24,
                    left_rc.top + 48};
    ::DrawTextW(mem_dc, L"ITEMS IN YOUR CART", -1, &col_hdr,
                DT_LEFT | DT_VCENTER | DT_SINGLELINE);

    int row_y = left_rc.top + 60;
    const int row_h = 46;
    const size_t max_rows =
        static_cast<size_t>(std::max<int>(1, (left_rc.bottom - row_y - 24) / row_h));
    const size_t start_idx = snapshot.items.size() > max_rows
                                 ? (snapshot.items.size() - max_rows)
                                 : 0;

    ::SelectObject(mem_dc, body_font);
    for (size_t i = start_idx; i < snapshot.items.size(); ++i) {
      const auto& item = snapshot.items[i];
      RECT name_rc = {left_rc.left + 24, row_y, left_rc.right - 250,
                      row_y + row_h};
      RECT qty_rc = {left_rc.right - 245, row_y, left_rc.right - 145,
                     row_y + row_h};
      RECT price_rc = {left_rc.right - 140, row_y, left_rc.right - 24,
                       row_y + row_h};
      ::SetTextColor(mem_dc, RGB(248, 250, 252));
      ::DrawTextW(mem_dc, item.name.c_str(), -1, &name_rc,
                  DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
      ::SetTextColor(mem_dc, RGB(148, 163, 184));
      ::DrawTextW(mem_dc, item.qty_label.c_str(), -1, &qty_rc,
                  DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
      ::SetTextColor(mem_dc, RGB(226, 232, 240));
      ::DrawTextW(mem_dc, item.line_total_label.c_str(), -1, &price_rc,
                  DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
      row_y += row_h;
    }

    // Right pane: totals & payment state
    RECT right_rc = {split_x + pad / 2, body_top, w - pad, body_bottom};
    ::FillRect(mem_dc, &right_rc, card_brush);

    int sum_y = right_rc.top + 28;
    const auto draw_summary_row = [&](const wchar_t* label,
                                      const std::wstring& val, COLORREF color) {
      RECT lrc = {right_rc.left + 28, sum_y, right_rc.right - 180, sum_y + 38};
      RECT rrc = {right_rc.right - 180, sum_y, right_rc.right - 28, sum_y + 38};
      ::SelectObject(mem_dc, subtitle_font);
      ::SetTextColor(mem_dc, RGB(148, 163, 184));
      ::DrawTextW(mem_dc, label, -1, &lrc, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
      ::SelectObject(mem_dc, body_font);
      ::SetTextColor(mem_dc, color);
      ::DrawTextW(mem_dc, val.c_str(), -1, &rrc,
                  DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
      sum_y += 42;
    };

    draw_summary_row(L"Subtotal", FormatRupeesFromPaise(snapshot.subtotal_paise),
                     RGB(226, 232, 240));
    if (snapshot.discount_paise > 0) {
      draw_summary_row(L"Discount",
                       L"-" + FormatRupeesFromPaise(snapshot.discount_paise),
                       RGB(52, 211, 153));
    }
    if (snapshot.tax_paise > 0) {
      draw_summary_row(L"Tax / GST", FormatRupeesFromPaise(snapshot.tax_paise),
                       RGB(226, 232, 240));
    }
    if (snapshot.tip_paise > 0) {
      draw_summary_row(L"Tip", FormatRupeesFromPaise(snapshot.tip_paise),
                       RGB(226, 232, 240));
    }

    // Highlighted Total card
    RECT total_box = {right_rc.left + 24, sum_y + 18, right_rc.right - 24,
                      sum_y + 136};
    ::FillRect(mem_dc, &total_box,
               snapshot.status == L"completed" ? accent_brush : header_brush);
    ::SelectObject(mem_dc, subtitle_font);
    ::SetTextColor(mem_dc, RGB(241, 245, 249));
    RECT tot_lbl = {total_box.left + 20, total_box.top + 12,
                    total_box.right - 20, total_box.top + 40};
    ::DrawTextW(mem_dc,
                snapshot.status == L"completed" ? L"AMOUNT PAID" : L"TOTAL DUE",
                -1, &tot_lbl, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
    ::SelectObject(mem_dc, total_font);
    ::SetTextColor(mem_dc, RGB(255, 255, 255));
    RECT tot_val = {total_box.left + 20, total_box.top + 42,
                    total_box.right - 20, total_box.bottom - 12};
    const std::wstring total_str = FormatRupeesFromPaise(snapshot.total_paise);
    ::DrawTextW(mem_dc, total_str.c_str(), -1, &tot_val,
                DT_LEFT | DT_VCENTER | DT_SINGLELINE);

    int footer_y = total_box.bottom + 24;
    if (snapshot.change_due_paise > 0) {
      draw_summary_row(L"Change Due",
                       FormatRupeesFromPaise(snapshot.change_due_paise),
                       RGB(52, 211, 153));
      footer_y = sum_y + 10;
    }
    if (!snapshot.payment_method.empty() && footer_y + 36 < right_rc.bottom) {
      ::SelectObject(mem_dc, subtitle_font);
      ::SetTextColor(mem_dc, RGB(148, 163, 184));
      RECT pm_rc = {right_rc.left + 28, footer_y, right_rc.right - 28,
                    footer_y + 36};
      std::wstring pm_line = L"Payment: " + snapshot.payment_method;
      if (!snapshot.invoice_number.empty()) {
        pm_line += L"  |  #" + snapshot.invoice_number;
      }
      ::DrawTextW(mem_dc, pm_line.c_str(), -1, &pm_rc,
                  DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
    }
  }

  ::BitBlt(hdc, 0, 0, w, h, mem_dc, 0, 0, SRCCOPY);

  ::SelectObject(mem_dc, old_font);
  ::SelectObject(mem_dc, old_bmp);
  ::DeleteObject(title_font);
  ::DeleteObject(subtitle_font);
  ::DeleteObject(body_font);
  ::DeleteObject(total_font);
  ::DeleteObject(bg_brush);
  ::DeleteObject(header_brush);
  ::DeleteObject(card_brush);
  ::DeleteObject(accent_brush);
  ::DeleteObject(mem_bmp);
  ::DeleteDC(mem_dc);
  ::EndPaint(hwnd, &ps);
}

void PosHardwareChannel::HandleMethodCall(
    const flutter::MethodCall<flutter::EncodableValue>& call,
    std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result) {
  const std::string& method = call.method_name();
  const auto* args = std::get_if<flutter::EncodableMap>(call.arguments());

  if (method == "requestHardwarePermissions") {
    result->Success(flutter::EncodableValue(true));
    return;
  }

  if (method == "listUsbPrinters") {
    std::shared_ptr<flutter::MethodResult<flutter::EncodableValue>> shared_res(
        result.release());
    std::weak_ptr<ChannelState> weak_state = state_;
    std::thread([shared_res, weak_state]() {
      std::string err;
      auto printers = EnumeratePhysicalPrinters(&err);
      DispatchToUiThread(
          weak_state, [shared_res, weak_state, printers = std::move(printers),
                       err = std::move(err)]() {
            auto st = weak_state.lock();
            if (!st || !st->alive.load()) return;
            if (!err.empty()) {
              shared_res->Error("WIN32_PRINTER_LIST_ERROR", err);
            } else {
              shared_res->Success(flutter::EncodableValue(printers));
            }
          });
    }).detach();
    return;
  }

  if (method == "writeRawPrinter" || method == "printUsb") {
    std::string printer_name = GetStringArg(args, "printerName");
    if (printer_name.empty()) {
      printer_name = GetStringArg(args, "deviceName");
    }
    const auto first_non_ws = printer_name.find_first_not_of(" \t\r\n");
    if (first_non_ws == std::string::npos) {
      printer_name.clear();
    } else {
      const auto last_non_ws = printer_name.find_last_not_of(" \t\r\n");
      printer_name =
          printer_name.substr(first_non_ws, last_non_ws - first_non_ws + 1);
    }

    std::vector<uint8_t> bytes;
    if (!GetBytesArg(args, "bytes", &bytes) || bytes.empty()) {
      result->Error("INVALID_ARGS",
                    "Non-empty ESC/POS bytes are required.");
      return;
    }

    std::shared_ptr<flutter::MethodResult<flutter::EncodableValue>> shared_res(
        result.release());
    std::weak_ptr<ChannelState> weak_state = state_;
    std::thread([shared_res, weak_state,
                 printer_name = std::move(printer_name),
                 bytes = std::move(bytes)]() mutable {
      if (printer_name.empty()) {
        printer_name = ResolveDefaultPhysicalPrinterName();
        if (printer_name.empty()) {
          DispatchToUiThread(weak_state, [shared_res, weak_state]() {
            auto st = weak_state.lock();
            if (!st || !st->alive.load()) return;
            shared_res->Error(
                "WIN32_NO_PHYSICAL_PRINTER",
                "No physical thermal printer found in Windows Printers & "
                "Scanners. Connect your USB thermal printer (install its "
                "Windows driver) or open Receipt Printer to choose "
                "LAN/Bluetooth.");
          });
          return;
        }
      }
      std::string err;
      const bool ok = WriteRawEscPosPrinter(printer_name, bytes, &err);
      DispatchToUiThread(
          weak_state, [shared_res, weak_state, ok, err = std::move(err)]() {
            auto st = weak_state.lock();
            if (!st || !st->alive.load()) return;
            if (ok) {
              shared_res->Success(flutter::EncodableValue(true));
            } else {
              shared_res->Error("WIN32_RAW_PRINT_ERROR", err);
            }
          });
    }).detach();
    return;
  }

  if (method == "listSerialPorts" || method == "listSerialScales") {
    std::shared_ptr<flutter::MethodResult<flutter::EncodableValue>> shared_res(
        result.release());
    std::weak_ptr<ChannelState> weak_state = state_;
    std::thread([shared_res, weak_state]() {
      auto ports = EnumerateSerialPorts();
      DispatchToUiThread(weak_state,
                         [shared_res, weak_state, ports = std::move(ports)]() {
                           auto st = weak_state.lock();
                           if (!st || !st->alive.load()) return;
                           shared_res->Success(flutter::EncodableValue(ports));
                         });
    }).detach();
    return;
  }

  if (method == "openSerialScale") {
    const std::string port = GetStringArg(args, "port");
    const int baud_rate = GetIntArg(args, "baudRate", 9600);
    const int data_bits = GetIntArg(args, "dataBits", 8);
    const std::string parity = GetStringArg(args, "parity", "none");
    const int stop_bits = GetIntArg(args, "stopBits", 1);
    const int timeout_ms = GetIntArg(args, "timeoutMs", 700);
    if (port.empty()) {
      result->Error("INVALID_ARGS", "COM port is required.");
      return;
    }

    std::shared_ptr<flutter::MethodResult<flutter::EncodableValue>> shared_res(
        result.release());
    std::weak_ptr<ChannelState> weak_state = state_;
    std::thread([shared_res, weak_state, port, baud_rate, data_bits, parity,
                 stop_bits, timeout_ms]() {
      auto st = weak_state.lock();
      if (!st || !st->alive.load()) return;
      std::string err;
      bool ok = false;
      {
        std::lock_guard<std::mutex> lock(st->scale_mutex);
        ok = EnsurePersistentScaleHandleLocked(st.get(), port, baud_rate,
                                               data_bits, parity, stop_bits,
                                               timeout_ms, &err);
      }
      DispatchToUiThread(
          weak_state, [shared_res, weak_state, ok, err = std::move(err)]() {
            auto alive_st = weak_state.lock();
            if (!alive_st || !alive_st->alive.load()) return;
            if (ok) {
              shared_res->Success(flutter::EncodableValue(true));
            } else {
              shared_res->Error("WIN32_SERIAL_OPEN_ERROR", err);
            }
          });
    }).detach();
    return;
  }

  if (method == "closeSerialScale") {
    std::shared_ptr<flutter::MethodResult<flutter::EncodableValue>> shared_res(
        result.release());
    std::weak_ptr<ChannelState> weak_state = state_;
    std::thread([shared_res, weak_state]() {
      if (auto st = weak_state.lock()) {
        st->CloseScaleHandle();
      }
      DispatchToUiThread(weak_state, [shared_res, weak_state]() {
        auto alive_st = weak_state.lock();
        if (!alive_st || !alive_st->alive.load()) return;
        shared_res->Success(flutter::EncodableValue(true));
      });
    }).detach();
    return;
  }

  if (method == "readSerialWeight") {
    const std::string port = GetStringArg(args, "port");
    const int baud_rate = GetIntArg(args, "baudRate", 9600);
    const int data_bits = GetIntArg(args, "dataBits", 8);
    const std::string parity = GetStringArg(args, "parity", "none");
    const int stop_bits = GetIntArg(args, "stopBits", 1);
    const std::string command = GetStringArg(args, "command", "");
    const int timeout_ms = GetIntArg(args, "timeoutMs", 800);

    if (port.empty()) {
      result->Error("INVALID_ARGS", "COM port is required.");
      return;
    }

    std::shared_ptr<flutter::MethodResult<flutter::EncodableValue>> shared_res(
        result.release());
    std::weak_ptr<ChannelState> weak_state = state_;
    std::thread([shared_res, weak_state, port, baud_rate, data_bits, parity,
                 stop_bits, command, timeout_ms]() {
      auto st = weak_state.lock();
      if (!st || !st->alive.load()) return;
      std::string line;
      std::string err;
      const bool ok = ReadPersistentSerialWeightLine(
          st, port, baud_rate, data_bits, parity, stop_bits, command,
          timeout_ms, &line, &err);
      DispatchToUiThread(
          weak_state, [shared_res, weak_state, ok, line = std::move(line),
                       err = std::move(err)]() {
            auto alive_st = weak_state.lock();
            if (!alive_st || !alive_st->alive.load()) return;
            if (ok) {
              shared_res->Success(flutter::EncodableValue(line));
            } else {
              shared_res->Error("WIN32_SERIAL_READ_ERROR", err);
            }
          });
    }).detach();
    return;
  }

  if (method == "writeSerialRaw") {
    const std::string port = GetStringArg(args, "port");
    const int baud_rate = GetIntArg(args, "baudRate", 9600);
    const int data_bits = GetIntArg(args, "dataBits", 8);
    const std::string parity = GetStringArg(args, "parity", "none");
    const int stop_bits = GetIntArg(args, "stopBits", 1);
    std::vector<uint8_t> bytes;

    if (port.empty() || !GetBytesArg(args, "bytes", &bytes) || bytes.empty()) {
      result->Error("INVALID_ARGS",
                    "COM port and non-empty bytes are required.");
      return;
    }

    std::shared_ptr<flutter::MethodResult<flutter::EncodableValue>> shared_res(
        result.release());
    std::weak_ptr<ChannelState> weak_state = state_;
    std::thread([shared_res, weak_state, port, bytes = std::move(bytes),
                 baud_rate, data_bits, parity, stop_bits]() {
      std::string err;
      const bool ok = WriteSerialRawBytes(port, bytes, baud_rate, data_bits,
                                          parity, stop_bits, &err);
      DispatchToUiThread(
          weak_state, [shared_res, weak_state, ok, err = std::move(err)]() {
            auto st = weak_state.lock();
            if (!st || !st->alive.load()) return;
            if (ok) {
              shared_res->Success(flutter::EncodableValue(true));
            } else {
              shared_res->Error("WIN32_SERIAL_WRITE_ERROR", err);
            }
          });
    }).detach();
    return;
  }

  if (method == "playBeep") {
    const int freq_hz = GetIntArg(args, "freqHz", 1000);
    const int duration_ms = GetIntArg(args, "durationMs", 70);
    const double volume = GetDoubleArg(args, "volume", 0.75);
    PlayBeepWaveform(freq_hz, duration_ms, volume);
    result->Success(flutter::EncodableValue(true));
    return;
  }

  if (method == "playSound") {
    const std::string effect = GetStringArg(args, "effect", "cartAdd");
    const double volume = GetDoubleArg(args, "volume", 0.75);
    PlayEffectWaveform(effect, volume);
    result->Success(flutter::EncodableValue(true));
    return;
  }

  if (method == "getAutoStart") {
    result->Success(flutter::EncodableValue(ReadAutoStartEnabled()));
    return;
  }

  if (method == "setAutoStart") {
    const bool enabled = GetBoolArg(args, "enabled", false);
    std::string err;
    if (WriteAutoStartEnabled(enabled, &err)) {
      result->Success(flutter::EncodableValue(enabled));
    } else {
      result->Error("WIN32_AUTOSTART_ERROR", err);
    }
    return;
  }

  if (method == "listDisplays" || method == "listExternalDisplays") {
    result->Success(flutter::EncodableValue(EnumerateDisplays()));
    return;
  }

  if (method == "showCfdPayload") {
    const CfdSnapshot snap = ParseCfdSnapshot(args);
    const bool shown = ShowSecondaryCfdWindow(snap);
    result->Success(flutter::EncodableValue(shown));
    return;
  }

  if (method == "dismissCfd") {
    DestroySecondaryCfdWindow();
    result->Success(flutter::EncodableValue(true));
    return;
  }

  if (method == "listHidScanners") {
    result->Success(flutter::EncodableValue(EnumerateHidKeyboardScanners()));
    return;
  }

  if (method == "launchInstaller") {
    const std::string path = GetStringArg(args, "path");
    const bool silent = GetBoolArg(args, "silent", false);
    std::string err;
    if (LaunchVerifiedInstaller(path, silent, &err)) {
      result->Success(flutter::EncodableValue(true));
    } else {
      result->Error("WIN32_INSTALLER_LAUNCH_ERROR", err);
    }
    return;
  }

  result->NotImplemented();
}
