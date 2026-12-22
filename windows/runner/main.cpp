#include <flutter/dart_project.h>
#include <flutter/flutter_view_controller.h>
#include <flutter_windows.h>
#include <windows.h>

#include <algorithm>

#include "flutter_window.h"
#include "utils.h"

namespace {

constexpr wchar_t kWindowTitle[] = L"SelfX POS";
constexpr wchar_t kWindowClassName[] = L"FLUTTER_RUNNER_WIN32_WINDOW";
constexpr wchar_t kGlobalSingleInstanceMutex[] =
    L"Global\\SelfXPOS_SingleInstance_Mutex";
constexpr wchar_t kLocalSingleInstanceMutex[] =
    L"Local\\SelfXPOS_SingleInstance_Mutex";

HANDLE AcquireSingleInstanceMutex(bool* already_running) {
  *already_running = false;
  HANDLE mutex =
      ::CreateMutexW(nullptr, TRUE, kGlobalSingleInstanceMutex);
  if (mutex == nullptr && ::GetLastError() == ERROR_ACCESS_DENIED) {
    // Fall back to session-local mutex if Global\ namespace is restricted.
    mutex = ::CreateMutexW(nullptr, TRUE, kLocalSingleInstanceMutex);
  }
  if (mutex != nullptr && ::GetLastError() == ERROR_ALREADY_EXISTS) {
    *already_running = true;
  }
  return mutex;
}

void FocusExistingPosWindow() {
  HWND existing = ::FindWindowW(kWindowClassName, kWindowTitle);
  if (existing != nullptr) {
    if (::IsIconic(existing)) {
      ::ShowWindow(existing, SW_RESTORE);
    } else {
      ::ShowWindow(existing, SW_SHOW);
    }
    ::SetForegroundWindow(existing);
  }
}

}  // namespace

int APIENTRY wWinMain(_In_ HINSTANCE instance, _In_opt_ HINSTANCE prev,
                      _In_ wchar_t* command_line, _In_ int show_command) {
  // Prevent multiple POS instances from colliding on COM ports, USB printers,
  // and SQLite WAL locks (F-26). Bring existing instance to the foreground.
  bool already_running = false;
  HANDLE single_instance_mutex = AcquireSingleInstanceMutex(&already_running);
  if (already_running) {
    FocusExistingPosWindow();
    if (single_instance_mutex != nullptr) {
      ::CloseHandle(single_instance_mutex);
    }
    return EXIT_SUCCESS;
  }

  // Attach to console when present (e.g., 'flutter run') or create a
  // new console when running with a debugger.
  if (!::AttachConsole(ATTACH_PARENT_PROCESS) && ::IsDebuggerPresent()) {
    CreateAndAttachConsole();
  }

  // Initialize COM, so that it is available for use in the library and/or
  // plugins.
  ::CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

  flutter::DartProject project(L"data");

  std::vector<std::string> command_line_arguments =
      GetCommandLineArguments();

  project.set_dart_entrypoint_arguments(std::move(command_line_arguments));

  // Clamp initial logical window size cleanly within the primary monitor work area.
  unsigned int initial_width = 1360;
  unsigned int initial_height = 820;
  RECT work_area{};
  if (::SystemParametersInfoW(SPI_GETWORKAREA, 0, &work_area, 0)) {
    const POINT pt = {work_area.left, work_area.top};
    HMONITOR monitor = ::MonitorFromPoint(pt, MONITOR_DEFAULTTOPRIMARY);
    UINT dpi = FlutterDesktopGetDpiForMonitor(monitor);
    const double scale = dpi > 0 ? (static_cast<double>(dpi) / 96.0) : 1.0;
    const int avail_logical_w =
        static_cast<int>(static_cast<double>(work_area.right - work_area.left) / scale);
    const int avail_logical_h =
        static_cast<int>(static_cast<double>(work_area.bottom - work_area.top) / scale);
    if (avail_logical_w > 0 && avail_logical_h > 0) {
      initial_width = static_cast<unsigned int>(
          std::clamp(avail_logical_w - 40, 360, static_cast<int>(initial_width)));
      initial_height = static_cast<unsigned int>(
          std::clamp(avail_logical_h - 40, 600, static_cast<int>(initial_height)));
    }
  }

  FlutterWindow window(project);
  Win32Window::Point origin(10, 10);
  Win32Window::Size size(initial_width, initial_height);
  if (!window.Create(kWindowTitle, origin, size)) {
    ::CoUninitialize();
    if (single_instance_mutex != nullptr) {
      ::ReleaseMutex(single_instance_mutex);
      ::CloseHandle(single_instance_mutex);
    }
    return EXIT_FAILURE;
  }
  window.SetQuitOnClose(true);

  ::MSG msg;
  while (::GetMessage(&msg, nullptr, 0, 0)) {
    ::TranslateMessage(&msg);
    ::DispatchMessage(&msg);
  }

  ::CoUninitialize();
  if (single_instance_mutex != nullptr) {
    ::ReleaseMutex(single_instance_mutex);
    ::CloseHandle(single_instance_mutex);
  }
  return EXIT_SUCCESS;
}
