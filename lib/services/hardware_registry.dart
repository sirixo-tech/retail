import 'dart:async';
import 'package:flutter/foundation.dart';
import '../core/models.dart';
import '../data/local_store.dart';
import 'hardware_transport.dart';
import 'lan_discovery_service.dart';
import 'printer_service.dart';

/// Shared live hardware hub & telemetry across POS screens:
///  - HID barcode scanner events
///  - Live native hot-plug monitoring (`com.selfx.pos/hardware_events` on Windows C++ & Android Kotlin)
///  - Discovered USB, Bluetooth, LAN `/24`, HID, Serial Scale & External Display devices
///  - Automatic offline print queue flush upon printer reconnect
class PosHardwareTelemetry extends ChangeNotifier {
  static final PosHardwareTelemetry instance = PosHardwareTelemetry._();
  PosHardwareTelemetry._();

  String? _lastScannedCode;
  DateTime? _lastScannedAt;
  int _scanCount = 0;

  List<DiscoveredHardwareDevice> _usbPrinters = const [];
  List<DiscoveredHardwareDevice> _bluetoothPrinters = const [];
  List<LanDiscoveredPrinter> _lanPrinters = const [];
  List<DiscoveredHardwareDevice> _serialScales = const [];
  List<DiscoveredHardwareDevice> _hidScanners = const [];
  List<DiscoveredHardwareDevice> _externalDisplays = const [];

  int _pendingPrintJobsCount = 0;
  bool _isRefreshing = false;
  String? _lastUsbError;
  String? _lastHardwareEvent;
  DateTime? _lastHardwareEventAt;

  StreamSubscription<Map<String, dynamic>>? _hardwareEventSub;
  Timer? _debounceTimer;
  PosPrinterConfig Function()? _configProvider;
  PosLocalStore? _localStore;
  String? _storeId;
  Future<PrintQueueFlushResult> Function(PosPrinterConfig config, PosLocalStore store)?
      _flushOverride;

  String? get lastScannedCode => _lastScannedCode;
  DateTime? get lastScannedAt => _lastScannedAt;
  int get scanCount => _scanCount;

  List<DiscoveredHardwareDevice> get usbPrinters => _usbPrinters;
  List<DiscoveredHardwareDevice> get bluetoothPrinters => _bluetoothPrinters;
  List<LanDiscoveredPrinter> get lanPrinters => _lanPrinters;
  List<DiscoveredHardwareDevice> get serialScales => _serialScales;
  List<DiscoveredHardwareDevice> get hidScanners => _hidScanners;
  List<DiscoveredHardwareDevice> get externalDisplays => _externalDisplays;

  bool get hasSecondaryDisplay => _externalDisplays.any((d) => d.connected);
  int get pendingPrintJobsCount => _pendingPrintJobsCount;
  bool get isRefreshing => _isRefreshing;
  String? get lastUsbError => _lastUsbError;
  String? get lastHardwareEvent => _lastHardwareEvent;
  DateTime? get lastHardwareEventAt => _lastHardwareEventAt;
  bool get isMonitoring => _hardwareEventSub != null;

  void recordBarcodeScan(String code) {
    final trimmed = code.trim();
    if (trimmed.isEmpty) return;
    _lastScannedCode = trimmed;
    _lastScannedAt = DateTime.now();
    _scanCount++;
    notifyListeners();
  }

  void updatePendingPrintJobsCount(int count) {
    final safe = count < 0 ? 0 : count;
    if (_pendingPrintJobsCount == safe) return;
    _pendingPrintJobsCount = safe;
    notifyListeners();
  }

  @visibleForTesting
  void setUsbPrintersForTesting(List<DiscoveredHardwareDevice> devices) {
    _usbPrinters = List<DiscoveredHardwareDevice>.unmodifiable(devices);
    notifyListeners();
  }

  @visibleForTesting
  void setLastUsbErrorForTesting(String? error) {
    _lastUsbError = error;
    notifyListeners();
  }

  /// Starts listening to native Windows (`WM_DEVICECHANGE`) and Android
  /// (USB/Bluetooth/Display `BroadcastReceiver`) hot-plug events.
  ///
  /// Whenever hardware changes (e.g., USB thermal printer re-attached or BT
  /// printer reconnected), automatically refreshes connected peripherals AND
  /// flushes any pending jobs in `offline_print_queue`.
  void startHardwareMonitoring({
    PosPrinterConfig Function()? configProvider,
    PosLocalStore? localStore,
    String? storeId,
    Stream<Map<String, dynamic>>? eventStreamOverride,
    Duration debounce = const Duration(milliseconds: 450),
    Future<PrintQueueFlushResult> Function(PosPrinterConfig config, PosLocalStore store)?
        flushOverride,
  }) {
    _configProvider = configProvider ?? _configProvider;
    _localStore = localStore ?? _localStore;
    _storeId = storeId ?? _storeId;
    _flushOverride = flushOverride;
    if (_localStore != null) {
      PosPrinterService.configureOfflineQueue(_localStore);
      _refreshPendingCount();
    }

    _hardwareEventSub?.cancel();
    final stream = eventStreamOverride ?? hardwareEventsStream();
    _hardwareEventSub = stream.listen((event) {
      _lastHardwareEvent =
          (event['event'] ?? event['type'] ?? 'hardware_changed').toString();
      _lastHardwareEventAt = DateTime.now();
      notifyListeners();

      _debounceTimer?.cancel();
      _debounceTimer = Timer(debounce, () {
        unawaited(_handleHotPlugRefresh());
      });
    });
  }

  void stopHardwareMonitoring() {
    _debounceTimer?.cancel();
    _debounceTimer = null;
    _hardwareEventSub?.cancel();
    _hardwareEventSub = null;
    _configProvider = null;
    _localStore = null;
    _storeId = null;
    _flushOverride = null;
  }

  Future<void> _refreshPendingCount() async {
    final store = _localStore;
    if (store == null) return;
    try {
      final cnt = await store.pendingPrintJobCount(storeId: _storeId);
      updatePendingPrintJobsCount(cnt);
    } catch (_) {}
  }

  Future<void> _handleHotPlugRefresh() async {
    await refreshHardwareStatus(includeBluetoothDiscovery: false);
    final cfg = _configProvider?.call();
    final store = _localStore;
    final activeStoreId = _storeId;
    if (cfg != null && store != null) {
      try {
        final pending = await store.pendingPrintJobCount(storeId: activeStoreId);
        if (pending > 0) {
          if (_flushOverride != null) {
            await _flushOverride!(cfg, store);
          } else {
            await PosPrinterService.flushOfflinePrintQueue(
              config: cfg,
              localStore: store,
              storeId: activeStoreId,
            );
          }
        }
      } catch (_) {}
    }
    await _refreshPendingCount();
  }

  /// Refreshes all connected local hardware (USB, paired BT, HID, Serial scales,
  /// and external displays) in parallel without blocking the UI thread.
  Future<void> refreshHardwareStatus({
    bool includeBluetoothDiscovery = false,
  }) async {
    if (_isRefreshing) return;
    _isRefreshing = true;
    notifyListeners();
    try {
      Future<List<DiscoveredHardwareDevice>> scanUsb() async {
        if (!supportsNativeUsb) {
          _lastUsbError = null;
          return const <DiscoveredHardwareDevice>[];
        }
        try {
          final found = await discoverUsbPrinters();
          _lastUsbError = null;
          return found;
        } catch (err) {
          final cleaned =
              err.toString().replaceFirst(RegExp(r'^Exception:\s*'), '').trim();
          _lastUsbError = cleaned.isNotEmpty ? cleaned : err.toString();
          return const <DiscoveredHardwareDevice>[];
        }
      }

      final results = await Future.wait<List<DiscoveredHardwareDevice>>([
        scanUsb(),
        supportsNativeBluetooth
            ? discoverBluetoothPrinters(discoverUnpaired: includeBluetoothDiscovery)
                .catchError((_) => const <DiscoveredHardwareDevice>[])
            : Future.value(const <DiscoveredHardwareDevice>[]),
        discoverSerialScalePorts().catchError((_) => const <DiscoveredHardwareDevice>[]),
        discoverHidScanners().catchError((_) => const <DiscoveredHardwareDevice>[]),
        discoverExternalDisplays().catchError((_) => const <DiscoveredHardwareDevice>[]),
      ]);
      _usbPrinters = results[0];
      _bluetoothPrinters = results[1];
      _serialScales = results[2];
      _hidScanners = results[3];
      _externalDisplays = results[4];
      await _refreshPendingCount();
    } finally {
      _isRefreshing = false;
      notifyListeners();
    }
  }

  /// Scans the local `/24` subnet for TCP 9100 ESC/POS thermal printers and caches
  /// the live results on this telemetry hub.
  Future<List<LanDiscoveredPrinter>> scanLanPrinters({
    String? subnetOrIp,
    int port = 9100,
    int maxConcurrency = 24,
    Duration connectTimeout = const Duration(milliseconds: 450),
    void Function(int scanned, int total)? onProgress,
  }) async {
    final discovered = await LanDiscoveryService.scanSubnet(
      subnetOrIp: subnetOrIp,
      port: port,
      maxConcurrency: maxConcurrency,
      connectTimeout: connectTimeout,
      onProgress: onProgress,
    );
    _lanPrinters = discovered;
    notifyListeners();
    return discovered;
  }
}
