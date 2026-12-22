import 'dart:js_interop';
import 'dart:js_interop_unsafe';

class DiscoveredHardwareDevice {
  final String name;
  final String id;
  final String detail;
  final String transport;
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

String get currentPlatformName => 'web';
bool get supportsDirectLanTcp => false;
bool get supportsNativeUsb => false;
bool get supportsNativeBluetooth => false;
bool get supportsBrowserPrint => false;

bool get supportsWebSerial {
  try {
    final nav = globalContext.getProperty<JSObject?>('navigator'.toJS);
    if (nav == null) return false;
    return nav.hasProperty('serial'.toJS).toDart;
  } catch (_) {
    return false;
  }
}

Stream<Map<String, dynamic>> hardwareEventsStream() => const Stream.empty();

Future<void> requestNativeHardwarePermissions() async {}

Future<List<DiscoveredHardwareDevice>> discoverUsbPrinters() async => const [];

Future<List<DiscoveredHardwareDevice>> discoverBluetoothPrinters({
  bool discoverUnpaired = true,
}) async =>
    const [];

Future<List<DiscoveredHardwareDevice>> discoverHidScanners() async => const [];

Future<List<DiscoveredHardwareDevice>> discoverSerialScalePorts() async {
  if (!supportsWebSerial) return const [];
  try {
    final nav = globalContext.getProperty<JSObject?>('navigator'.toJS);
    final serial = nav?.getProperty<JSObject?>('serial'.toJS);
    if (serial == null) return const [];
    final promise = serial.callMethod<JSPromise<JSArray<JSAny?>>>('getPorts'.toJS);
    final ports = (await promise.toDart).toDart;
    final out = <DiscoveredHardwareDevice>[];
    for (var i = 0; i < ports.length; i++) {
      out.add(DiscoveredHardwareDevice(
        name: 'Authorized Web Serial Scale #${i + 1}',
        id: 'webserial-$i',
        detail: 'Browser Web Serial Port (Ready)',
        transport: 'serial',
        connected: true,
      ));
    }
    return out;
  } catch (_) {
    return const [];
  }
}

Future<List<Map<String, dynamic>>> listNativeDisplayInfos() async => const [];

Future<List<DiscoveredHardwareDevice>> discoverExternalDisplays() async {
  return const [
    DiscoveredHardwareDevice(
      name: 'Secondary Browser Window (CFD)',
      id: 'web-cfd-window',
      detail: 'BroadcastChannel live sync · Drag onto 2nd monitor',
      transport: 'display',
      connected: true,
    ),
  ];
}

Future<void> sendUsbEscPos(String deviceId, List<int> bytes) async {
  throw UnsupportedError('Direct USB ESC/POS requires the native Android or Windows POS app.');
}

Future<void> sendBluetoothEscPos(String addressOrPort, List<int> bytes) async {
  throw UnsupportedError('Direct Bluetooth ESC/POS requires the native Android or Windows POS app.');
}

Future<void> sendLanTcpEscPos(String host, int port, List<int> bytes) async {
  throw UnsupportedError('Direct LAN TCP 9100 requires the native Android, Windows, macOS, or Linux POS app.');
}

Future<bool> pingLanPrinter(String host, int port) async => false;

Future<void> browserPrintEscPosFallback(String plainTextReceipt, int paperMm) async {
  throw UnsupportedError('Direct USB, LAN, or Bluetooth thermal printing is required.');
}
