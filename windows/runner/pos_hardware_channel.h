#ifndef RUNNER_POS_HARDWARE_CHANNEL_H_
#define RUNNER_POS_HARDWARE_CHANNEL_H_

#include <windows.h>

#include <flutter/binary_messenger.h>
#include <flutter/encodable_value.h>
#include <flutter/event_channel.h>
#include <flutter/event_sink.h>
#include <flutter/method_channel.h>

#include <atomic>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

// Native Win32 hardware & OS bridge for SelfX Retail POS on Windows:
//  - MethodChannel "com.selfx.pos/hardware"
//  - EventChannel  "com.selfx.pos/hardware_events"
//
// Exposes direct zero-PowerShell Win32 APIs for USB/Spooler ESC/POS thermal
// printers, persistent RS232/USB/Bluetooth SPP COM port handles (no DTR/RTS
// toggle per poll), WinMM waveform chime audio honoring volume, HKCU boot
// auto-start registry keys, EnumDisplayMonitors multi-monitor detection +
// native monitor-#2 Customer Facing Display (CFD) window, Raw Input HID barcode
// scanner enumeration, ShellExecuteExW OTA installer launcher, and
// WM_DEVICECHANGE hot-plug notifications.
class PosHardwareChannel {
 public:
  // Custom Win32 message posted by worker threads to marshal MethodResult
  // callbacks safely onto the main UI thread.
  static constexpr UINT kWmHardwareCallback = WM_APP + 0x41;

  // Shared cross-thread state owned via std::shared_ptr so detached worker
  // threads NEVER capture raw `this` (eliminates shutdown UAF — F-25).
  struct ChannelState {
    HWND hwnd = nullptr;
    std::atomic<bool> alive{true};

    // Persistent COM port handle for weighing scale polling (F-12).
    std::mutex scale_mutex;
    HANDLE scale_handle = INVALID_HANDLE_VALUE;
    std::string scale_port;
    int scale_baud = 0;
    int scale_data_bits = 8;
    std::string scale_parity = "none";
    int scale_stop_bits = 1;

    ~ChannelState() { CloseScaleHandleLocked(); }

    void CloseScaleHandleLocked() {
      if (scale_handle != INVALID_HANDLE_VALUE) {
        ::CloseHandle(scale_handle);
        scale_handle = INVALID_HANDLE_VALUE;
      }
      scale_port.clear();
    }

    void CloseScaleHandle() {
      std::lock_guard<std::mutex> lock(scale_mutex);
      CloseScaleHandleLocked();
    }
  };

  struct CfdLine {
    std::wstring name;
    std::wstring qty_label;
    std::wstring line_total_label;
  };

  struct CfdSnapshot {
    std::wstring store_name = L"SelfX Retail";
    std::wstring store_tagline = L"Customer Display Terminal";
    std::wstring customer_name;
    std::wstring status = L"idle";
    std::wstring payment_method;
    std::wstring invoice_number;
    std::wstring qr_string;
    std::wstring qr_provider;
    int64_t subtotal_paise = 0;
    int64_t tax_paise = 0;
    int64_t discount_paise = 0;
    int64_t tip_paise = 0;
    int64_t total_paise = 0;
    int64_t change_due_paise = 0;
    std::vector<CfdLine> items;
  };

  PosHardwareChannel(HWND hwnd, flutter::BinaryMessenger* messenger);
  ~PosHardwareChannel();

  PosHardwareChannel(const PosHardwareChannel&) = delete;
  PosHardwareChannel& operator=(const PosHardwareChannel&) = delete;

  // Forwards WM_DEVICECHANGE notifications to Dart listeners on
  // com.selfx.pos/hardware_events.
  void HandleDeviceChange(WPARAM wparam);

  // Executes a marshaled callback posted via kWmHardwareCallback on the UI
  // thread. Static so queued callbacks are safely freed even during teardown.
  static void HandleCallbackMessage(LPARAM lparam);

  // Win32 window procedure for the secondary Customer Facing Display (CFD).
  static LRESULT CALLBACK CfdWindowProc(HWND hwnd, UINT message, WPARAM wparam,
                                        LPARAM lparam) noexcept;

 private:
  void HandleMethodCall(
      const flutter::MethodCall<flutter::EncodableValue>& call,
      std::unique_ptr<flutter::MethodResult<flutter::EncodableValue>> result);

  static void DispatchToUiThread(std::weak_ptr<ChannelState> weak_state,
                                 std::function<void()> callback);
  void EmitHardwareEvent(const char* event_name);

  // Secondary Customer Facing Display (CFD) window strictly on monitor #2 (F-34).
  bool ShowSecondaryCfdWindow(const CfdSnapshot& snapshot);
  void DestroySecondaryCfdWindow();
  static void PaintCfdWindow(HWND hwnd, const CfdSnapshot& snapshot);

  std::shared_ptr<ChannelState> state_;
  HDEVNOTIFY device_notify_handle_ = nullptr;

  HWND cfd_hwnd_ = nullptr;
  CfdSnapshot cfd_snapshot_;

  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>>
      method_channel_;
  std::unique_ptr<flutter::EventChannel<flutter::EncodableValue>>
      event_channel_;

  std::mutex event_sink_mutex_;
  std::unique_ptr<flutter::EventSink<flutter::EncodableValue>> event_sink_;
};

#endif  // RUNNER_POS_HARDWARE_CHANNEL_H_
