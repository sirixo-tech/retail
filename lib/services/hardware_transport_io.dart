import 'dart:async';
import 'dart:convert';
import 'dart:ffi';
import 'dart:io';
import 'package:flutter/services.dart' hide Size;

/// Win32 `DOC_INFO_1W` structure for emergency `dart:ffi` fallback if native
/// runner MethodChannel is unavailable (e.g. standalone test harness).
final class _WinDocInfo1W extends Struct {
  external Pointer<Uint16> pDocName;
  external Pointer<Uint16> pOutputFile;
  external Pointer<Uint16> pDatatype;
}

typedef _GetProcessHeapNative = Pointer<Void> Function();
typedef _GetProcessHeapDart = Pointer<Void> Function();
typedef _HeapAllocNative = Pointer<Void> Function(Pointer<Void> hHeap, Uint32 dwFlags, Size dwBytes);
typedef _HeapAllocDart = Pointer<Void> Function(Pointer<Void> hHeap, int dwFlags, int dwBytes);
typedef _HeapFreeNative = Int32 Function(Pointer<Void> hHeap, Uint32 dwFlags, Pointer<Void> lpMem);
typedef _HeapFreeDart = int Function(Pointer<Void> hHeap, int dwFlags, Pointer<Void> lpMem);
typedef _GetLastErrorNative = Uint32 Function();
typedef _GetLastErrorDart = int Function();
typedef _OpenPrinterWNative = Int32 Function(Pointer<Uint16> pPrinterName, Pointer<IntPtr> phPrinter, Pointer<Void> pDefault);
typedef _OpenPrinterWDart = int Function(Pointer<Uint16> pPrinterName, Pointer<IntPtr> phPrinter, Pointer<Void> pDefault);
typedef _StartDocPrinterWNative = Uint32 Function(IntPtr hPrinter, Uint32 level, Pointer<_WinDocInfo1W> pDocInfo);
typedef _StartDocPrinterWDart = int Function(int hPrinter, int level, Pointer<_WinDocInfo1W> pDocInfo);
typedef _StartPagePrinterNative = Int32 Function(IntPtr hPrinter);
typedef _StartPagePrinterDart = int Function(int hPrinter);
typedef _WritePrinterNative = Int32 Function(IntPtr hPrinter, Pointer<Uint8> pBuf, Uint32 cbBuf, Pointer<Uint32> pcWritten);
typedef _WritePrinterDart = int Function(int hPrinter, Pointer<Uint8> pBuf, int cbBuf, Pointer<Uint32> pcWritten);
typedef _EndPagePrinterNative = Int32 Function(IntPtr hPrinter);
typedef _EndPagePrinterDart = int Function(int hPrinter);
typedef _EndDocPrinterNative = Int32 Function(IntPtr hPrinter);
typedef _EndDocPrinterDart = int Function(int hPrinter);
typedef _ClosePrinterNative = Int32 Function(IntPtr hPrinter);
typedef _ClosePrinterDart = int Function(int hPrinter);

class _Win32RawSpoolerFallback {
  static const int _heapZeroMemory = 0x00000008;
  static _Win32RawSpoolerFallback? _cached;
  static _Win32RawSpoolerFallback get instance => _cached ??= _Win32RawSpoolerFallback._open();

  final Pointer<Void> _heap;
  final _HeapAllocDart _heapAlloc;
  final _HeapFreeDart _heapFree;
  final _GetLastErrorDart _getLastError;
  final _OpenPrinterWDart _openPrinterW;
  final _StartDocPrinterWDart _startDocPrinterW;
  final _StartPagePrinterDart _startPagePrinter;
  final _WritePrinterDart _writePrinter;
  final _EndPagePrinterDart _endPagePrinter;
  final _EndDocPrinterDart _endDocPrinter;
  final _ClosePrinterDart _closePrinter;

  _Win32RawSpoolerFallback._(
    this._heap,
    this._heapAlloc,
    this._heapFree,
    this._getLastError,
    this._openPrinterW,
    this._startDocPrinterW,
    this._startPagePrinter,
    this._writePrinter,
    this._endPagePrinter,
    this._endDocPrinter,
    this._closePrinter,
  );

  factory _Win32RawSpoolerFallback._open() {
    final kernel32 = DynamicLibrary.open('kernel32.dll');
    final winspool = DynamicLibrary.open('winspool.drv');
    final getProcessHeap =
        kernel32.lookupFunction<_GetProcessHeapNative, _GetProcessHeapDart>('GetProcessHeap');
    final heap = getProcessHeap();
    if (heap == nullptr) throw Exception('Win32 GetProcessHeap returned null.');
    return _Win32RawSpoolerFallback._(
      heap,
      kernel32.lookupFunction<_HeapAllocNative, _HeapAllocDart>('HeapAlloc'),
      kernel32.lookupFunction<_HeapFreeNative, _HeapFreeDart>('HeapFree'),
      kernel32.lookupFunction<_GetLastErrorNative, _GetLastErrorDart>('GetLastError'),
      winspool.lookupFunction<_OpenPrinterWNative, _OpenPrinterWDart>('OpenPrinterW'),
      winspool.lookupFunction<_StartDocPrinterWNative, _StartDocPrinterWDart>('StartDocPrinterW'),
      winspool.lookupFunction<_StartPagePrinterNative, _StartPagePrinterDart>('StartPagePrinter'),
      winspool.lookupFunction<_WritePrinterNative, _WritePrinterDart>('WritePrinter'),
      winspool.lookupFunction<_EndPagePrinterNative, _EndPagePrinterDart>('EndPagePrinter'),
      winspool.lookupFunction<_EndDocPrinterNative, _EndDocPrinterDart>('EndDocPrinter'),
      winspool.lookupFunction<_ClosePrinterNative, _ClosePrinterDart>('ClosePrinter'),
    );
  }

  Pointer<Void> _allocZeroed(int byteCount, List<Pointer<Void>> pool) {
    final size = byteCount <= 0 ? 1 : byteCount;
    final ptr = _heapAlloc(_heap, _heapZeroMemory, size);
    if (ptr == nullptr) throw Exception('Win32 HeapAlloc failed (err=${_getLastError()}).');
    pool.add(ptr);
    return ptr;
  }

  Pointer<Uint16> _allocUtf16(String value, List<Pointer<Void>> pool) {
    final units = value.codeUnits;
    final ptr = _allocZeroed((units.length + 1) * 2, pool).cast<Uint16>();
    final view = ptr.asTypedList(units.length + 1);
    view.setAll(0, units);
    view[units.length] = 0;
    return ptr;
  }

  void sendRaw(String printerName, List<int> bytes, {String docName = 'SelfX POS Receipt'}) {
    if (bytes.isEmpty) return;
    final pool = <Pointer<Void>>[];
    int hPrinter = 0;
    bool docStarted = false;
    bool pageStarted = false;
    try {
      final printerNamePtr = _allocUtf16(printerName, pool);
      final hPrinterPtr = _allocZeroed(sizeOf<IntPtr>(), pool).cast<IntPtr>();
      if (_openPrinterW(printerNamePtr, hPrinterPtr, nullptr) == 0 || hPrinterPtr.value == 0) {
        throw Exception('OpenPrinterW failed for "$printerName" (err=${_getLastError()}).');
      }
      hPrinter = hPrinterPtr.value;

      final docInfoPtr = _allocZeroed(sizeOf<_WinDocInfo1W>(), pool).cast<_WinDocInfo1W>();
      docInfoPtr.ref
        ..pDocName = _allocUtf16(docName, pool)
        ..pOutputFile = nullptr
        ..pDatatype = _allocUtf16('RAW', pool);
      if (_startDocPrinterW(hPrinter, 1, docInfoPtr) == 0) {
        throw Exception('StartDocPrinterW failed (err=${_getLastError()}).');
      }
      docStarted = true;
      if (_startPagePrinter(hPrinter) == 0) {
        throw Exception('StartPagePrinter failed (err=${_getLastError()}).');
      }
      pageStarted = true;

      final dataPtr = _allocZeroed(bytes.length, pool).cast<Uint8>();
      dataPtr.asTypedList(bytes.length).setAll(0, bytes);
      final writtenPtr = _allocZeroed(sizeOf<Uint32>(), pool).cast<Uint32>();
      var offset = 0;
      while (offset < bytes.length) {
        writtenPtr.value = 0;
        final chunkPtr = Pointer<Uint8>.fromAddress(dataPtr.address + offset);
        final ok = _writePrinter(hPrinter, chunkPtr, bytes.length - offset, writtenPtr);
        final written = writtenPtr.value;
        if (ok == 0 || written <= 0) {
          throw Exception('WritePrinter failed at $offset/${bytes.length} (err=${_getLastError()}).');
        }
        offset += written;
      }
    } finally {
      if (pageStarted && hPrinter != 0) _endPagePrinter(hPrinter);
      if (docStarted && hPrinter != 0) _endDocPrinter(hPrinter);
      if (hPrinter != 0) _closePrinter(hPrinter);
      for (final ptr in pool) {
        _heapFree(_heap, 0, ptr);
      }
    }
  }
}

class DiscoveredHardwareDevice {
  final String name;
  final String id;
  final String detail;
  final String transport; // usb | bluetooth | lan_tcp | hid | serial | display
  final bool connected;
  final bool isDefault;
  final bool isPaired;

  const DiscoveredHardwareDevice({
    required this.name,
    required this.id,
    required this.detail,
    required this.transport,
    this.connected = true,
    this.isDefault = false,
    this.isPaired = true,
  });
}

const MethodChannel _hardwareChannel = MethodChannel('com.selfx.pos/hardware');
const EventChannel _hardwareEventChannel = EventChannel('com.selfx.pos/hardware_events');

String get currentPlatformName {
  if (Platform.isAndroid) return 'android';
  if (Platform.isWindows) return 'windows';
  if (Platform.isMacOS) return 'macos';
  if (Platform.isLinux) return 'linux';
  if (Platform.isIOS) return 'ios';
  return 'native';
}

bool get supportsDirectLanTcp => true;
bool get supportsNativeUsb =>
    Platform.isAndroid || Platform.isWindows || Platform.isMacOS || Platform.isLinux;
bool get supportsNativeBluetooth => Platform.isAndroid || Platform.isWindows;
bool get supportsBrowserPrint => false;
bool get supportsWebSerial => false;

/// Live native hardware hot-plug event stream (`WM_DEVICECHANGE` on Windows C++,
/// USB/Bluetooth/Display `BroadcastReceiver` on Android Kotlin).
Stream<Map<String, dynamic>> hardwareEventsStream() {
  if (!Platform.isAndroid && !Platform.isWindows) {
    return const Stream.empty();
  }
  return _hardwareEventChannel.receiveBroadcastStream().map((event) {
    if (event is Map) {
      return Map<String, dynamic>.from(event);
    }
    return <String, dynamic>{'type': 'hardware_changed', 'raw': event?.toString()};
  }).handleError((_) {});
}

Future<void> requestNativeHardwarePermissions() async {
  if (Platform.isAndroid) {
    try {
      await _hardwareChannel.invokeMethod('requestHardwarePermissions');
    } catch (_) {}
  }
}

Future<List<DiscoveredHardwareDevice>> discoverUsbPrinters() async {
  if (Platform.isAndroid || Platform.isWindows) {
    final res = await _hardwareChannel.invokeMethod<List<dynamic>>('listUsbPrinters');
    final list = res ?? const [];
    return list.map((raw) {
      final m = Map<String, dynamic>.from(raw as Map);
      final name = (m['name'] ?? 'USB Thermal Printer').toString();
      final port = (m['port'] ?? '').toString();
      final driver = (m['driver'] ?? '').toString();
      final fallbackDetail = [
        if (port.isNotEmpty) port,
        if (driver.isNotEmpty) driver,
      ].join(' · ');
      return DiscoveredHardwareDevice(
        name: name,
        id: (m['id'] ?? name).toString(),
        detail: (m['detail'] ?? (fallbackDetail.isNotEmpty ? fallbackDetail : 'USB Thermal')).toString(),
        transport: 'usb',
        connected: m['isOnline'] == true || m['connected'] == true,
        isDefault: m['isDefault'] == true,
      );
    }).toList();
  }

  if (Platform.isMacOS || Platform.isLinux) {
    final proc = await Process.run('lpstat', ['-p']);
    if (proc.exitCode != 0) return const [];
    final lines = proc.stdout.toString().split('\n');
    final devices = <DiscoveredHardwareDevice>[];
    for (final line in lines) {
      final match = RegExp(r'^printer\s+(\S+)\s+(.*)$').firstMatch(line.trim());
      if (match != null) {
        final name = match.group(1)!;
        final status = match.group(2) ?? 'ready';
        devices.add(DiscoveredHardwareDevice(
          name: name,
          id: name,
          detail: 'CUPS · $status',
          transport: 'usb',
          connected: !status.toLowerCase().contains('disabled'),
        ));
      }
    }
    return devices;
  }

  return const [];
}

Future<List<DiscoveredHardwareDevice>> discoverBluetoothPrinters({
  bool discoverUnpaired = true,
}) async {
  if (Platform.isAndroid) {
    final res = await _hardwareChannel.invokeMethod<List<dynamic>>(
      'listBluetoothPrinters',
      {'discoverUnpaired': discoverUnpaired},
    );
    final list = res ?? const [];
    return list.map((raw) {
      final m = Map<String, dynamic>.from(raw as Map);
      return DiscoveredHardwareDevice(
        name: (m['name'] ?? 'Bluetooth Printer').toString(),
        id: (m['id'] ?? '').toString(),
        detail: (m['detail'] ?? 'Bluetooth SPP').toString(),
        transport: 'bluetooth',
        connected: m['connected'] != false,
        isPaired: m['paired'] != false,
      );
    }).toList();
  }

  if (Platform.isWindows) {
    // Native Win32 SetupAPI / SERIALCOMM enumeration for Windows Bluetooth SPP
    // virtual COM ports (zero PowerShell!).
    final serialRes = await _hardwareChannel.invokeMethod<List<dynamic>>('listSerialPorts');
    final serialList = serialRes ?? const [];
    final devices = <DiscoveredHardwareDevice>[];
    for (final raw in serialList) {
      final m = Map<String, dynamic>.from(raw as Map);
      final name = (m['name'] ?? '').toString();
      final port = (m['port'] ?? m['id'] ?? '').toString();
      final isBt = m['isBluetooth'] == true || name.toLowerCase().contains('bluetooth');
      if (isBt && port.isNotEmpty) {
        devices.add(DiscoveredHardwareDevice(
          name: name.isNotEmpty ? name : 'Bluetooth Serial Printer ($port)',
          id: port,
          detail: 'Windows BT SPP · $port',
          transport: 'bluetooth',
          connected: m['connected'] != false,
          isPaired: true,
        ));
      }
    }
    return devices;
  }

  return const [];
}

Future<void> sendUsbEscPos(String deviceId, List<int> bytes) async {
  if (Platform.isAndroid) {
    await _hardwareChannel.invokeMethod('printUsb', {
      'deviceName': deviceId,
      'bytes': Uint8List.fromList(bytes),
    });
    return;
  }

  if (Platform.isWindows) {
    final printerName = deviceId.trim();
    // Primary path: native C++ Win32 winspool.lib MethodChannel (zero PowerShell!).
    // When printerName is empty, native C++ auto-resolves the Windows default
    // (or first installed) physical printer for zero-config first-sale printing.
    try {
      await _hardwareChannel.invokeMethod('writeRawPrinter', {
        'printerName': printerName,
        'bytes': Uint8List.fromList(bytes),
      });
      return;
    } on MissingPluginException {
      // Fallback ONLY when running outside Flutter runner (e.g. pure Dart VM tests).
      if (printerName.isEmpty) {
        throw Exception('Select a Windows USB thermal printer first.');
      }
      _Win32RawSpoolerFallback.instance.sendRaw(printerName, bytes);
      return;
    }
  }

  if (Platform.isMacOS || Platform.isLinux) {
    final args = <String>[if (deviceId.trim().isNotEmpty) ...['-d', deviceId.trim()], '-o', 'raw'];
    final proc = await Process.start('lp', args);
    proc.stdin.add(bytes);
    await proc.stdin.close();
    final exit = await proc.exitCode;
    if (exit != 0) {
      final err = await utf8.decoder.bind(proc.stderr).join();
      throw Exception('CUPS USB print failed: $err');
    }
    return;
  }

  throw UnsupportedError('Direct USB printing is supported on Android, Windows, macOS, and Linux.');
}

Future<void> sendBluetoothEscPos(String addressOrPort, List<int> bytes) async {
  if (Platform.isAndroid) {
    await _hardwareChannel.invokeMethod('printBluetooth', {
      'address': addressOrPort,
      'bytes': Uint8List.fromList(bytes),
    });
    return;
  }

  if (Platform.isWindows) {
    final target = addressOrPort.trim();
    if (target.isEmpty) {
      throw Exception('Select a Bluetooth printer COM port first.');
    }
    if (RegExp(r'^COM\d+$', caseSensitive: false).hasMatch(target)) {
      await _hardwareChannel.invokeMethod('writeSerialRaw', {
        'port': target.toUpperCase(),
        'bytes': Uint8List.fromList(bytes),
        'baudRate': 9600,
        'dataBits': 8,
        'parity': 'none',
        'stopBits': 1,
      });
      return;
    }
    // Windows Bluetooth printers installed as spooler queues route via Win32 raw spooler.
    await sendUsbEscPos(target, bytes);
    return;
  }

  throw UnsupportedError('Direct Bluetooth ESC/POS printing is supported on Android and Windows.');
}

Future<void> sendLanTcpEscPos(String host, int port, List<int> bytes) async {
  final trimmed = host.trim();
  if (trimmed.isEmpty) {
    throw Exception('LAN printer IP address is empty.');
  }
  final socket = await Socket.connect(trimmed, port, timeout: const Duration(seconds: 4));
  try {
    socket.add(bytes);
    await socket.flush();
  } finally {
    await socket.close();
  }
}

Future<bool> pingLanPrinter(String host, int port) async {
  try {
    final socket = await Socket.connect(host.trim(), port, timeout: const Duration(seconds: 2));
    await socket.close();
    return true;
  } catch (_) {
    return false;
  }
}

Future<List<DiscoveredHardwareDevice>> discoverHidScanners() async {
  if (Platform.isAndroid || Platform.isWindows) {
    try {
      final res = await _hardwareChannel.invokeMethod<List<dynamic>>('listHidScanners');
      return (res ?? const []).map((raw) {
        final m = Map<String, dynamic>.from(raw as Map);
        return DiscoveredHardwareDevice(
          name: (m['name'] ?? 'HID Scanner').toString(),
          id: (m['id'] ?? '').toString(),
          detail: (m['detail'] ?? 'USB / BT HID Wedge').toString(),
          transport: 'hid',
          connected: m['connected'] != false,
        );
      }).toList();
    } catch (_) {
      return const [];
    }
  }
  return const [];
}

Future<List<DiscoveredHardwareDevice>> discoverSerialScalePorts() async {
  if (Platform.isAndroid || Platform.isWindows) {
    try {
      final method = Platform.isWindows ? 'listSerialPorts' : 'listSerialScales';
      final res = await _hardwareChannel.invokeMethod<List<dynamic>>(method);
      return (res ?? const []).map((raw) {
        final m = Map<String, dynamic>.from(raw as Map);
        final id = (m['port'] ?? m['id'] ?? '').toString();
        return DiscoveredHardwareDevice(
          name: (m['name'] ?? (id.isNotEmpty ? id : 'Serial Scale')).toString(),
          id: id,
          detail: (m['detail'] ?? (Platform.isWindows ? 'Win32 COM Serial Port' : 'USB OTG Serial')).toString(),
          transport: 'serial',
          connected: m['connected'] != false,
        );
      }).toList();
    } catch (_) {
      return const [];
    }
  }
  if (Platform.isMacOS || Platform.isLinux) {
    try {
      final devDir = Directory('/dev');
      if (!await devDir.exists()) return const [];
      final found = <DiscoveredHardwareDevice>[];
      await for (final entity in devDir.list()) {
        final name = entity.path.split('/').last;
        if (name.startsWith('cu.usbserial') ||
            name.startsWith('cu.usbmodem') ||
            name.startsWith('ttyUSB') ||
            name.startsWith('ttyACM')) {
          found.add(DiscoveredHardwareDevice(
            name: name,
            id: entity.path,
            detail: 'Serial Port (${entity.path})',
            transport: 'serial',
            connected: true,
          ));
        }
      }
      return found;
    } catch (_) {
      return const [];
    }
  }
  return const [];
}

/// Returns raw native monitor metadata (count, bounds, primary/presentation flags)
/// from Win32 `EnumDisplayMonitors` or Android `DisplayManager`.
Future<List<Map<String, dynamic>>> listNativeDisplayInfos() async {
  if (!Platform.isAndroid && !Platform.isWindows) return const [];
  try {
    final res = await _hardwareChannel.invokeMethod<List<dynamic>>('listDisplays');
    return (res ?? const []).map((raw) => Map<String, dynamic>.from(raw as Map)).toList();
  } catch (_) {
    return const [];
  }
}

Future<List<DiscoveredHardwareDevice>> discoverExternalDisplays() async {
  if (Platform.isAndroid || Platform.isWindows) {
    final infos = await listNativeDisplayInfos();
    return infos.map((m) {
      final isPrimary = m['isPrimary'] == true;
      final name = (m['name'] ?? 'Display').toString();
      return DiscoveredHardwareDevice(
        name: name,
        id: (m['id'] ?? name).toString(),
        detail: (m['detail'] ?? (isPrimary ? 'Primary POS Display' : 'Secondary Customer Display')).toString(),
        transport: 'display',
        connected: m['connected'] == true || !isPrimary,
        isDefault: isPrimary,
      );
    }).toList();
  }
  return const [];
}

Future<void> browserPrintEscPosFallback(String plainTextReceipt, int paperMm) async {
  throw UnsupportedError('Direct thermal printing replaces browser print on native POS apps.');
}
