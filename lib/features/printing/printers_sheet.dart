import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../data/local_store.dart';
import '../../data/pos_api_client.dart';
import '../../services/hardware_registry.dart';
import '../../services/hardware_transport.dart';
import '../../services/lan_discovery_service.dart';
import '../../services/printer_service.dart';

/// Clean Receipt Printer Setup Popup in Console Purple.
///
/// Supports all 4 unified transports backed by live Store Console `/printer-setup` templates:
///  - Segmented Tabs: `USB / System` | `LAN` | `Bluetooth` | `Print Agent`
///  - Real native USB/CUPS discovery (with Android OTG diagnostics), LAN `/24` subnet scan
///    + live `DLE EOT` status, Bluetooth bonded/discovered device scan, and live paired
///    Store Print Agent status (`GET /printers`) for phones/tablets without USB OTG.
///  - Instant `Test print` compiles the real `/printer-setup` template + logo via `POST /print-jobs`.
class PrintersSettingsSheet extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosPrinterConfig config;
  final ValueChanged<PosPrinterConfig> onSaved;
  final PosLocalStore? localStore;
  final bool asFullScreen;
  final VoidCallback? onBackToWorkspaces;

  const PrintersSettingsSheet({
    super.key,
    required this.api,
    required this.session,
    required this.config,
    required this.onSaved,
    this.localStore,
    this.asFullScreen = false,
    this.onBackToWorkspaces,
  });

  @override
  State<PrintersSettingsSheet> createState() => _PrintersSettingsSheetState();
}

class _PrintersSettingsSheetState extends State<PrintersSettingsSheet> {
  late String _driver; // 'usb' | 'lan_tcp' | 'bluetooth' | 'cloud_agent'
  late TextEditingController _hostCtrl;
  late TextEditingController _portCtrl;
  late String _usbDeviceId;
  late String _usbDeviceName;
  late String _btAddress;
  late String _btName;
  String? _cloudPrinterId;
  late int _paperMm;
  late bool _printingEnabled;
  late bool _autoPrint;
  late bool _autoPrintOnlineOrders;
  late bool _scanToPrint;

  bool _refreshing = false;
  bool _loadingCloudPrinters = false;
  List<CloudPrinterDto> _cloudPrinters = const [];
  String? _cloudPrintersError;
  bool _scanningLan = false;
  int _lanScanned = 0;
  int _lanTotal = 254;
  bool _busyAction = false;
  EscPosPrinterStatus? _manualLanStatus;
  String? _statusBanner;
  bool _statusError = false;
  int _pendingPrintJobs = 0;

  @override
  void initState() {
    super.initState();
    final c = widget.config;
    _driver = PosPrinterService.resolveDirectDriver(c);
    _hostCtrl = TextEditingController(text: c.host);
    _portCtrl = TextEditingController(text: '${c.port}');
    _usbDeviceId = c.usbDeviceId;
    _usbDeviceName = c.usbDeviceName;
    _btAddress = c.bluetoothAddress;
    _btName = c.bluetoothName;
    _cloudPrinterId = c.cloudPrinterId;
    _paperMm = const [56, 58, 80, 112].contains(c.paperMm) ? c.paperMm : 80;
    _printingEnabled = c.printingEnabled;
    _autoPrint = c.autoPrint;
    _autoPrintOnlineOrders = c.autoPrintOnlineOrders;
    _scanToPrint = c.scanToPrint;
    _pendingPrintJobs = PosHardwareTelemetry.instance.pendingPrintJobsCount;
    _refreshDevices(silent: true);
    _refreshPendingPrintCount();
    if (_driver == 'cloud_agent') {
      _loadCloudPrinters(silent: true);
    }
  }

  @override
  void dispose() {
    _hostCtrl.dispose();
    _portCtrl.dispose();
    super.dispose();
  }

  PosPrinterConfig _buildConfig({bool manualOverride = true}) {
    final trimmedHost = _hostCtrl.text.trim();
    return widget.config.copyWith(
      driver: _driver,
      name: _resolvedDisplayName,
      usbDeviceId: _usbDeviceId,
      usbDeviceName: _usbDeviceName,
      bluetoothAddress: _btAddress,
      bluetoothName: _btName,
      cloudPrinterId: _cloudPrinterId,
      host: trimmedHost,
      port: int.tryParse(_portCtrl.text.trim()) ?? 9100,
      paperMm: _paperMm,
      manualDriverOverride: manualOverride,
      printingEnabled: _printingEnabled,
      autoPrint: _autoPrint,
      autoPrintOnlineOrders: _autoPrintOnlineOrders,
      scanToPrint: _scanToPrint,
    );
  }

  String get _resolvedDisplayName {
    if (_driver == 'usb' && _usbDeviceName.isNotEmpty) return _usbDeviceName;
    if (_driver == 'bluetooth' && _btName.isNotEmpty) return _btName;
    if (_driver == 'lan_tcp' && _hostCtrl.text.trim().isNotEmpty) {
      return 'LAN Printer (${_hostCtrl.text.trim()})';
    }
    if (_driver == 'cloud_agent') {
      for (final p in _cloudPrinters) {
        if (_cloudPrinterId != null && p.id == _cloudPrinterId) {
          return p.name;
        }
      }
      return 'Store Print Agent';
    }
    return 'Receipt Printer';
  }

  void _persistLive() {
    widget.onSaved(_buildConfig(manualOverride: true));
  }

  Future<void> _refreshPendingPrintCount() async {
    final store = widget.localStore;
    if (store == null) return;
    try {
      final cnt = await store.pendingPrintJobCount();
      PosHardwareTelemetry.instance.updatePendingPrintJobsCount(cnt);
      if (mounted) setState(() => _pendingPrintJobs = cnt);
    } catch (_) {}
  }

  Future<void> _loadCloudPrinters({bool silent = false}) async {
    final storeId = widget.session.storeId.trim();
    if (storeId.isEmpty) return;
    if (mounted) {
      setState(() {
        _loadingCloudPrinters = true;
        if (!silent) _cloudPrintersError = null;
      });
    }
    try {
      final list = await widget.api.fetchPrinters(storeId);
      if (mounted) {
        setState(() {
          _cloudPrinters = list;
          _cloudPrintersError = null;
          _loadingCloudPrinters = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loadingCloudPrinters = false;
          if (!silent) {
            _cloudPrintersError = e.toString();
          }
        });
      }
    }
  }

  Future<void> _refreshDevices({bool silent = false}) async {
    setState(() {
      _refreshing = true;
      if (!silent) _statusBanner = null;
    });
    try {
      if (_driver == 'cloud_agent') {
        await _loadCloudPrinters(silent: silent);
        await _refreshPendingPrintCount();
        return;
      }
      if (_driver == 'bluetooth') {
        await requestNativeHardwarePermissions();
      }
      await PosHardwareTelemetry.instance.refreshHardwareStatus(
        includeBluetoothDiscovery: _driver == 'bluetooth' && !silent,
      );
      await _refreshPendingPrintCount();
      if (_driver == 'lan_tcp' && _hostCtrl.text.trim().isNotEmpty) {
        final st = await LanDiscoveryService.probePrinterStatus(
          _hostCtrl.text.trim(),
          port: int.tryParse(_portCtrl.text.trim()) ?? 9100,
        );
        if (mounted) setState(() => _manualLanStatus = st);
      }
    } catch (e) {
      if (mounted && !silent) {
        setState(() {
          _statusError = true;
          _statusBanner = e.toString();
        });
      }
    } finally {
      if (mounted) setState(() => _refreshing = false);
    }
  }

  Future<void> _scanLanSubnet() async {
    if (_scanningLan) return;
    setState(() {
      _scanningLan = true;
      _lanScanned = 0;
      _lanTotal = 254;
      _statusBanner = null;
    });
    try {
      final port = int.tryParse(_portCtrl.text.trim()) ?? 9100;
      final found = await PosHardwareTelemetry.instance.scanLanPrinters(
        port: port,
        onProgress: (scanned, total) {
          if (mounted) {
            setState(() {
              _lanScanned = scanned;
              _lanTotal = total;
            });
          }
        },
      );
      if (mounted) {
        setState(() {
          _scanningLan = false;
          _statusError = false;
          _statusBanner = found.isEmpty
              ? 'No LAN thermal printers responded on TCP port $port. You can enter an IP manually below.'
              : 'Found ${found.length} LAN thermal printer(s) on your network.';
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _scanningLan = false;
          _statusError = true;
          _statusBanner = 'LAN scan error: $e';
        });
      }
    }
  }

  Future<void> _probeManualLan() async {
    final host = _hostCtrl.text.trim();
    final port = int.tryParse(_portCtrl.text.trim()) ?? 9100;
    if (host.isEmpty) {
      setState(() {
        _statusError = true;
        _statusBanner = 'Enter a LAN printer IP address first.';
      });
      return;
    }
    setState(() {
      _busyAction = true;
      _statusBanner = null;
    });
    try {
      final st = await LanDiscoveryService.probePrinterStatus(host, port: port);
      _persistLive();
      if (mounted) {
        setState(() {
          _busyAction = false;
          _manualLanStatus = st;
          _statusError = !st.reachable;
          _statusBanner = '$host:$port — ${st.statusLabel}';
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _busyAction = false;
          _statusError = true;
          _statusBanner = e.toString();
        });
      }
    }
  }

  Future<void> _runTestPrint([PosPrinterConfig? overrideCfg]) async {
    final cfg = overrideCfg ?? _buildConfig();
    if (!cfg.printingEnabled) {
      setState(() {
        _statusError = true;
        _statusBanner = 'Turn on "Printing on this device" below to send a test print.';
      });
      return;
    }
    setState(() {
      _busyAction = true;
      _statusBanner = null;
    });
    try {
      final jobs = await widget.api.compilePrintJobs(
        storeId: widget.session.storeId,
        printerId: cfg.isCloudAgentDriver ? cfg.cloudPrinterId : null,
        kind: 'receipt',
        purpose: 'test',
        clientPrintMode: cfg.clientPrintMode,
        agentId: PosPrinterService.defaultAgentId,
        paperWidthMm: cfg.paperMm,
      );
      if (jobs.isEmpty && !cfg.isCloudAgentDriver) {
        throw Exception(
          'Server did not return a compiled test print payload. Check your connection and /printer-setup.',
        );
      }
      final msg = await PosPrinterService.executeServerPrintJobs(
        config: cfg,
        jobs: jobs,
        api: widget.api,
        storeId: widget.session.storeId,
        localStore: widget.localStore,
        enqueueOnFailure: false,
      );
      if (mounted) {
        setState(() {
          _busyAction = false;
          _statusError = false;
          _statusBanner = msg;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _busyAction = false;
          _statusError = true;
          _statusBanner = e.toString();
        });
      }
    }
  }

  Future<void> _flushOfflinePrintQueue() async {
    setState(() {
      _busyAction = true;
      _statusBanner = null;
    });
    try {
      final res = await PosPrinterService.flushOfflinePrintQueue(
        config: _buildConfig(),
        localStore: widget.localStore,
      );
      await _refreshPendingPrintCount();
      if (mounted) {
        setState(() {
          _busyAction = false;
          _pendingPrintJobs = res.remainingCount;
          _statusError = res.failedCount > 0 && res.printedCount == 0;
          _statusBanner = res.printedCount > 0
              ? 'Printed ${res.printedCount} queued receipt(s)${res.remainingCount > 0 ? ' · ${res.remainingCount} remaining' : ''}.'
              : (res.lastError ?? 'No queued print jobs pending.');
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _busyAction = false;
          _statusError = true;
          _statusBanner = e.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final content = ListenableBuilder(
      listenable: PosHardwareTelemetry.instance,
      builder: (context, _) {
        final telemetry = PosHardwareTelemetry.instance;
        final queuedCount = _pendingPrintJobs > telemetry.pendingPrintJobsCount
            ? _pendingPrintJobs
            : telemetry.pendingPrintJobsCount;

        return SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(18, 16, 18, 18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Top Info Card
              Container(
                padding: const EdgeInsets.all(13),
                decoration: BoxDecoration(
                  color: PosTheme.mutedSurfaceOf(context),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: PosTheme.borderOf(context)),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        color: PosTheme.accentViolet.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(11),
                      ),
                      child: const Icon(
                        Icons.print_rounded,
                        color: PosTheme.accentViolet,
                        size: 20,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Receipt printer',
                            style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                          const SizedBox(height: 1),
                          Text(
                            'Select a printer below, then use Test print to verify your /printer-setup template & logo.',
                            style: TextStyle(
                              fontSize: 11.8,
                              color: PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),

              // 4-Tab Segmented Transport Bar: USB / System | LAN | Bluetooth | Print Agent
              Container(
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(
                  color: PosTheme.mutedSurfaceOf(context),
                  borderRadius: BorderRadius.circular(13),
                  border: Border.all(color: PosTheme.borderOf(context)),
                ),
                child: Row(
                  children: [
                    _segmentTab('usb', Icons.usb_rounded, 'USB / System'),
                    _segmentTab('lan_tcp', Icons.wifi_rounded, 'LAN'),
                    _segmentTab('bluetooth', Icons.bluetooth_rounded, 'Bluetooth'),
                    _segmentTab('cloud_agent', Icons.cloud_done_outlined, 'Print Agent'),
                  ],
                ),
              ),
              const SizedBox(height: 14),

              // Active Transport Panel
              if (_driver == 'usb')
                _buildUsbTab(telemetry.usbPrinters, telemetry.lastUsbError),
              if (_driver == 'lan_tcp') _buildLanTab(telemetry.lanPrinters),
              if (_driver == 'bluetooth') _buildBluetoothTab(telemetry.bluetoothPrinters),
              if (_driver == 'cloud_agent') _buildCloudAgentTab(),

              // Compact Paper Width Row
              const SizedBox(height: 12),
              Row(
                children: [
                  Text(
                    'Paper width',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                  const Spacer(),
                  for (final mm in const [56, 80, 112])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text('$mm mm', style: const TextStyle(fontSize: 11.5)),
                        selected: (_paperMm == mm) || (mm == 56 && _paperMm == 58),
                        onSelected: (_) {
                          setState(() => _paperMm = mm);
                          _persistLive();
                        },
                      ),
                    ),
                ],
              ),

              if (queuedCount > 0) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                  decoration: BoxDecoration(
                    color: PosTheme.amberBg,
                    borderRadius: BorderRadius.circular(13),
                    border: Border.all(color: PosTheme.amberBorder),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.queue_rounded, size: 18, color: PosTheme.amber),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          '$queuedCount queued offline print job(s) waiting for printer',
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.amber,
                          ),
                        ),
                      ),
                      ElevatedButton(
                        onPressed: _busyAction ? null : _flushOfflinePrintQueue,
                        style: ElevatedButton.styleFrom(
                          backgroundColor: PosTheme.accentViolet,
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          minimumSize: const Size(0, 34),
                          visualDensity: VisualDensity.standard,
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                        child: const Text(
                          'Flush Queued Prints',
                          style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              if (_statusBanner != null) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
                  decoration: BoxDecoration(
                    color: _statusError ? PosTheme.roseBg : PosTheme.emeraldBg,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: _statusError ? PosTheme.roseBorder : PosTheme.emeraldBorder,
                    ),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        _statusError
                            ? Icons.error_outline_rounded
                            : Icons.check_circle_outline_rounded,
                        size: 16,
                        color: _statusError ? PosTheme.rose : PosTheme.emerald,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _statusBanner!,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: _statusError ? PosTheme.rose : PosTheme.emerald,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              const SizedBox(height: 16),
              Text(
                'PRINTING OPTIONS',
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.8,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              const SizedBox(height: 8),

              // 4 Clean Retail Printing Option Cards
              _optionToggleCard(
                title: 'Printing on this device',
                subtitle: _driver == 'cloud_agent'
                    ? 'Store Print Agent is active. Receipts queue to the counter Print Agent using /printer-setup.'
                    : 'Physical printing is active. Receipts print server-compiled templates directly from this register.',
                value: _printingEnabled,
                onChanged: (v) {
                  setState(() => _printingEnabled = v);
                  _persistLive();
                },
              ),
              const SizedBox(height: 8),
              _optionToggleCard(
                title: 'Auto-print receipt on checkout',
                subtitle:
                    'Automatically print configured copies when a POS sale completes.',
                value: _autoPrint,
                onChanged: (v) {
                  setState(() => _autoPrint = v);
                  _persistLive();
                },
              ),
              const SizedBox(height: 8),
              _optionToggleCard(
                title: 'Auto-print on new online orders',
                subtitle:
                    'Print packing slip & invoice when a new online order arrives.',
                value: _autoPrintOnlineOrders,
                onChanged: (v) {
                  setState(() => _autoPrintOnlineOrders = v);
                  _persistLive();
                },
              ),
              const SizedBox(height: 8),
              _optionToggleCard(
                title: 'Scan to print',
                subtitle:
                    'Print store copy automatically when a Kiosk/Order QR is scanned.',
                value: _scanToPrint,
                onChanged: (v) {
                  setState(() => _scanToPrint = v);
                  _persistLive();
                },
              ),
            ],
          ),
        );
      },
    );

    final footer = Row(
      children: [
        OutlinedButton.icon(
          onPressed: _busyAction ? null : () => _runTestPrint(),
          icon: _busyAction
              ? const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.receipt_long_rounded, size: 15),
          label: const Text('Test print', style: TextStyle(fontWeight: FontWeight.w700)),
        ),
        const Spacer(),
        ElevatedButton(
          onPressed: () {
            _persistLive();
            if (!widget.asFullScreen) {
              Navigator.of(context).pop();
            } else {
              setState(() {
                _statusError = false;
                _statusBanner = 'Printer settings saved.';
              });
            }
          },
          style: ElevatedButton.styleFrom(
            backgroundColor: PosTheme.accentViolet,
            foregroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 11),
          ),
          child: Text(
            widget.asFullScreen ? 'Save Printer' : 'Done',
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
        ),
      ],
    );

    if (!widget.asFullScreen) {
      return PosGradientModal(
        eyebrow: 'RECEIPT PRINTER',
        title: 'Receipt printer',
        subtitle: _buildConfig().transportLabel,
        icon: Icons.print_rounded,
        headerAction: PosGradientModal.headerPillButton(
          icon: Icons.refresh_rounded,
          label: _refreshing ? 'Scanning...' : 'Refresh',
          onTap: () => _refreshDevices(),
        ),
        maxWidth: 640,
        maxHeight: 740,
        body: content,
        footer: footer,
      );
    }

    return Scaffold(
      backgroundColor: PosTheme.canvasOf(context),
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Container(
              constraints: const BoxConstraints(maxWidth: 720),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: PosTheme.borderOf(context)),
              ),
              child: Column(
                children: [
                  Container(
                    padding: const EdgeInsets.fromLTRB(18, 14, 16, 14),
                    decoration: const BoxDecoration(
                      gradient: PosTheme.drawerHeaderGradient,
                      borderRadius: BorderRadius.vertical(top: Radius.circular(21)),
                    ),
                    child: Row(
                      children: [
                        if (widget.onBackToWorkspaces != null) ...[
                          IconButton(
                            tooltip: 'Workspaces',
                            onPressed: widget.onBackToWorkspaces,
                            icon: const Icon(Icons.home_outlined, color: Colors.white),
                          ),
                          const SizedBox(width: 4),
                        ],
                        const Icon(Icons.print_rounded, color: Colors.white, size: 22),
                        const SizedBox(width: 10),
                        const Expanded(
                          child: Text(
                            'Receipt printer',
                            style: TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w800,
                              color: Colors.white,
                            ),
                          ),
                        ),
                        PosGradientModal.headerPillButton(
                          icon: Icons.refresh_rounded,
                          label: _refreshing ? 'Scanning...' : 'Refresh',
                          onTap: () => _refreshDevices(),
                        ),
                      ],
                    ),
                  ),
                  Expanded(child: content),
                  Container(
                    padding: const EdgeInsets.fromLTRB(18, 12, 18, 14),
                    decoration: BoxDecoration(
                      border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
                    ),
                    child: footer,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _segmentTab(String driverId, IconData icon, String label) {
    final active = _driver == driverId;
    return Expanded(
      child: InkWell(
        key: ValueKey('printer-tab-$driverId'),
        onTap: () {
          setState(() {
            _driver = driverId;
            _statusBanner = null;
          });
          _persistLive();
          if (driverId == 'usb' || driverId == 'bluetooth') {
            _refreshDevices(silent: true);
          } else if (driverId == 'cloud_agent') {
            _loadCloudPrinters(silent: true);
          }
        },
        borderRadius: BorderRadius.circular(10),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 140),
          padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 4),
          decoration: BoxDecoration(
            color: active ? PosTheme.accentViolet : Colors.transparent,
            borderRadius: BorderRadius.circular(10),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(
                icon,
                size: 14,
                color: active ? Colors.white : PosTheme.mutedInkOf(context),
              ),
              const SizedBox(width: 4),
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    color: active ? Colors.white : PosTheme.inkOf(context),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildUsbTab(
    List<DiscoveredHardwareDevice> usbPrinters,
    String? lastUsbError,
  ) {
    if (usbPrinters.isEmpty) {
      return _emptyPrinterCard(
        icon: Icons.usb_off_rounded,
        title: supportsNativeUsb
            ? 'No USB / System printers found'
            : 'USB printing requires Windows or Android POS',
        subtitle: supportsNativeUsb
            ? 'Turn ON OTG Connection in Android Settings if using a USB-C adapter, or switch to the Print Agent tab.'
            : 'Switch to the LAN or Print Agent tab to print over Wi-Fi or via your counter Print Agent.',
        diagnosticNote:
            (lastUsbError != null && lastUsbError.trim().isNotEmpty)
                ? 'USB scan error: ${lastUsbError.trim()}'
                : null,
        ctaLabel: 'Refresh',
        onCta: () => _refreshDevices(),
      );
    }

    final noExplicitUsbSelected = _driver == 'usb' &&
        _usbDeviceId.trim().isEmpty &&
        _usbDeviceName.trim().isEmpty;
    DiscoveredHardwareDevice? autoFallbackDevice;
    if (noExplicitUsbSelected) {
      autoFallbackDevice = usbPrinters.firstWhere(
        (d) => d.isDefault,
        orElse: () => usbPrinters.firstWhere(
          (d) => d.connected,
          orElse: () => usbPrinters.first,
        ),
      );
    }
    final defaultTitle = currentPlatformName == 'windows'
        ? 'Windows Default'
        : 'System Default';

    return Column(
      children: usbPrinters.map((dev) {
        final selected = _driver == 'usb' &&
            ((_usbDeviceId.trim().isNotEmpty && _usbDeviceId == dev.id) ||
                (_usbDeviceName.trim().isNotEmpty && _usbDeviceName == dev.name));
        final isAutoFallback =
            autoFallbackDevice != null && identical(dev, autoFallbackDevice);
        String? badgeLabel;
        if (dev.isDefault && isAutoFallback) {
          badgeLabel = '$defaultTitle · Auto-selected if none picked';
        } else if (isAutoFallback) {
          badgeLabel = 'Auto-selected if none picked';
        } else if (dev.isDefault) {
          badgeLabel = defaultTitle;
        }
        return _printerDeviceRow(
          name: dev.name,
          detail: dev.detail,
          online: dev.connected,
          selected: selected,
          badgeLabel: badgeLabel,
          onSelect: () {
            setState(() {
              _driver = 'usb';
              _usbDeviceId = dev.id;
              _usbDeviceName = dev.name;
            });
            _persistLive();
          },
          onTestPrint: () {
            setState(() {
              _driver = 'usb';
              _usbDeviceId = dev.id;
              _usbDeviceName = dev.name;
            });
            _persistLive();
            _runTestPrint();
          },
        );
      }).toList(),
    );
  }

  Widget _buildLanTab(List<LanDiscoveredPrinter> discovered) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                discovered.isEmpty
                    ? 'Auto-discover ESC/POS printers on local /24 network'
                    : '${discovered.length} LAN printer(s) detected',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
            ),
            const SizedBox(width: 8),
            ElevatedButton.icon(
              key: const ValueKey('printer-scan-lan-btn'),
              onPressed: _scanningLan ? null : _scanLanSubnet,
              icon: _scanningLan
                  ? const SizedBox(
                      width: 13,
                      height: 13,
                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                    )
                  : const Icon(Icons.radar_rounded, size: 15),
              label: Text(
                _scanningLan ? 'Scanning $_lanScanned/$_lanTotal' : 'Scan Network',
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
              ),
              style: ElevatedButton.styleFrom(
                backgroundColor: PosTheme.accentViolet,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                minimumSize: const Size(0, 34),
                visualDensity: VisualDensity.standard,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
            ),
          ],
        ),
        if (discovered.isNotEmpty) ...[
          const SizedBox(height: 10),
          ...discovered.map((p) {
            final selected =
                _driver == 'lan_tcp' && _hostCtrl.text.trim() == p.host;
            return _printerDeviceRow(
              name: 'LAN Printer (${p.host})',
              detail: '${p.status.statusLabel} · TCP ${p.port} · ${p.latencyMs}ms',
              online: p.status.isReady || p.status.reachable,
              selected: selected,
              onSelect: () {
                setState(() {
                  _driver = 'lan_tcp';
                  _hostCtrl.text = p.host;
                  _portCtrl.text = '${p.port}';
                  _manualLanStatus = p.status;
                });
                _persistLive();
              },
              onTestPrint: () {
                setState(() {
                  _driver = 'lan_tcp';
                  _hostCtrl.text = p.host;
                  _portCtrl.text = '${p.port}';
                  _manualLanStatus = p.status;
                });
                _persistLive();
                _runTestPrint();
              },
            );
          }),
        ],
        const SizedBox(height: 10),
        // Manual LAN IP & Port Card
        Container(
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Text(
                    'Manual IP & Port',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w800,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  const Spacer(),
                  if (_manualLanStatus != null)
                    Text(
                      _manualLanStatus!.statusLabel,
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: _manualLanStatus!.isReady
                            ? PosTheme.emerald
                            : PosTheme.amber,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    flex: 3,
                    child: TextField(
                      controller: _hostCtrl,
                      onChanged: (_) => _persistLive(),
                      decoration: const InputDecoration(
                        labelText: 'Printer IP Address',
                        hintText: '192.168.1.100',
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    flex: 1,
                    child: TextField(
                      controller: _portCtrl,
                      keyboardType: TextInputType.number,
                      onChanged: (_) => _persistLive(),
                      decoration: const InputDecoration(
                        labelText: 'Port',
                        hintText: '9100',
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  OutlinedButton(
                    onPressed: _busyAction ? null : _probeManualLan,
                    child: const Text('Check', style: TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildBluetoothTab(List<DiscoveredHardwareDevice> btPrinters) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                btPrinters.isEmpty
                    ? 'Paired & nearby Bluetooth thermal printers'
                    : '${btPrinters.length} Bluetooth printer(s) found',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
            ),
            ElevatedButton.icon(
              key: const ValueKey('printer-scan-bt-btn'),
              onPressed: _refreshing ? null : () => _refreshDevices(),
              icon: const Icon(Icons.bluetooth_searching_rounded, size: 15),
              label: Text(
                _refreshing ? 'Scanning...' : 'Scan Bluetooth',
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
              ),
              style: ElevatedButton.styleFrom(
                backgroundColor: PosTheme.accentViolet,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                minimumSize: const Size(0, 34),
                visualDensity: VisualDensity.standard,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        if (btPrinters.isEmpty)
          _emptyPrinterCard(
            icon: Icons.bluetooth_disabled_rounded,
            title: supportsNativeBluetooth
                ? 'No Bluetooth thermal printers found'
                : 'Bluetooth ESC/POS requires Android or Windows POS',
            subtitle: supportsNativeBluetooth
                ? 'Pair your Bluetooth thermal printer in OS Bluetooth Settings, then tap Scan Bluetooth.'
                : 'Use LAN TCP 9100, Print Agent, or the native Android / Windows POS app.',
            ctaLabel: 'Scan Bluetooth',
            onCta: () => _refreshDevices(),
          )
        else
          ...btPrinters.map((dev) {
            final selected = _driver == 'bluetooth' &&
                (_btAddress == dev.id || _btName == dev.name);
            return _printerDeviceRow(
              name: dev.name,
              detail: '${dev.detail}${dev.isPaired ? ' · Paired' : ' · Nearby'}',
              online: dev.connected,
              selected: selected,
              onSelect: () {
                setState(() {
                  _driver = 'bluetooth';
                  _btAddress = dev.id;
                  _btName = dev.name;
                });
                _persistLive();
              },
              onTestPrint: () {
                setState(() {
                  _driver = 'bluetooth';
                  _btAddress = dev.id;
                  _btName = dev.name;
                });
                _persistLive();
                _runTestPrint();
              },
            );
          }),
      ],
    );
  }

  Widget _buildCloudAgentTab() {
    final onlineCount = _cloudPrinters.where((p) => p.isOnline).length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: PosTheme.accentViolet.withValues(alpha: 0.08),
            borderRadius: BorderRadius.circular(13),
            border: Border.all(
              color: PosTheme.accentViolet.withValues(alpha: 0.25),
            ),
          ),
          child: Row(
            children: [
              const Icon(
                Icons.cloud_done_rounded,
                size: 18,
                color: PosTheme.accentViolet,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  'Send POS bills, online orders & reports straight to your counter\'s paired SelfX Print Agent — no USB cable needed on mobile phones.',
                  style: TextStyle(
                    fontSize: 11.6,
                    fontWeight: FontWeight.w600,
                    color: PosTheme.inkOf(context),
                    height: 1.3,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            Expanded(
              child: Text(
                _loadingCloudPrinters
                    ? 'Checking paired Store Print Agents...'
                    : (_cloudPrinters.isEmpty
                        ? 'Store Print Agent queue ready (uses store default)'
                        : '$onlineCount of ${_cloudPrinters.length} store printer(s) online'),
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
            ),
            ElevatedButton.icon(
              key: const ValueKey('printer-refresh-agent-btn'),
              onPressed: _loadingCloudPrinters
                  ? null
                  : () => _loadCloudPrinters(silent: false),
              icon: _loadingCloudPrinters
                  ? const SizedBox(
                      width: 13,
                      height: 13,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Icon(Icons.sync_rounded, size: 15),
              label: Text(
                _loadingCloudPrinters ? 'Checking...' : 'Check Status',
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
              ),
              style: ElevatedButton.styleFrom(
                backgroundColor: PosTheme.accentViolet,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                minimumSize: const Size(0, 34),
                visualDensity: VisualDensity.standard,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        if (_cloudPrinters.isEmpty)
          _emptyPrinterCard(
            icon: Icons.cloud_queue_rounded,
            title: _loadingCloudPrinters
                ? 'Loading paired store printers...'
                : 'Store Print Agent Mode Active',
            subtitle:
                'Jobs from this device will route through your store\'s paired Print Agent configured in Web Console -> Printer Setup.',
            diagnosticNote: _cloudPrintersError,
            ctaLabel: 'Refresh Store Printers',
            onCta: () => _loadCloudPrinters(silent: false),
          )
        else
          ..._cloudPrinters.map((p) {
            final selected = _driver == 'cloud_agent' &&
                (_cloudPrinterId == p.id ||
                    (_cloudPrinterId == null && (p.isPosReceipt || p.isDefault)));
            final detailParts = <String>[
              p.transport.toUpperCase(),
              p.driver.toUpperCase(),
              if (p.isPaperOut) 'Paper Out',
            ];
            return _printerDeviceRow(
              name: p.name,
              detail: detailParts.join(' · '),
              online: p.isOnline,
              selected: selected,
              badgeLabel: p.isPosReceipt
                  ? 'POS Receipt Default'
                  : (p.isDefault ? 'Store Default' : null),
              onSelect: () {
                setState(() {
                  _driver = 'cloud_agent';
                  _cloudPrinterId = p.id;
                });
                _persistLive();
              },
              onTestPrint: () {
                setState(() {
                  _driver = 'cloud_agent';
                  _cloudPrinterId = p.id;
                });
                _persistLive();
                _runTestPrint();
              },
            );
          }),
      ],
    );
  }

  Widget _emptyPrinterCard({
    required IconData icon,
    required String title,
    required String subtitle,
    String? diagnosticNote,
    required String ctaLabel,
    required VoidCallback onCta,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 20),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Column(
        children: [
          Icon(icon, size: 32, color: PosTheme.mutedInkOf(context)),
          const SizedBox(height: 8),
          Text(
            title,
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w800,
              color: PosTheme.inkOf(context),
            ),
          ),
          const SizedBox(height: 4),
          Text(
            subtitle,
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 11.8,
              color: PosTheme.mutedInkOf(context),
              height: 1.35,
            ),
          ),
          if (diagnosticNote != null && diagnosticNote.trim().isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: PosTheme.amberBg,
                borderRadius: BorderRadius.circular(9),
                border: Border.all(color: PosTheme.amberBorder),
              ),
              child: Text(
                diagnosticNote.trim(),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: PosTheme.amber,
                ),
              ),
            ),
          ],
          const SizedBox(height: 12),
          ElevatedButton.icon(
            onPressed: _refreshing ? null : onCta,
            icon: const Icon(Icons.refresh_rounded, size: 15),
            label: Text(ctaLabel, style: const TextStyle(fontWeight: FontWeight.w700)),
            style: ElevatedButton.styleFrom(
              backgroundColor: PosTheme.accentViolet,
              foregroundColor: Colors.white,
            ),
          ),
        ],
      ),
    );
  }

  Widget _printerDeviceRow({
    required String name,
    required String detail,
    required bool online,
    required bool selected,
    String? badgeLabel,
    required VoidCallback onSelect,
    required VoidCallback onTestPrint,
  }) {
    final dark = PosTheme.isDark(context);
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: selected
            ? (dark ? PosTheme.accentViolet.withValues(alpha: 0.16) : PosTheme.accentFaint)
            : PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(13),
        border: Border.all(
          color: selected ? PosTheme.accentViolet : PosTheme.borderOf(context),
          width: selected ? 1.6 : 1,
        ),
      ),
      child: Row(
        children: [
          Icon(
            selected ? Icons.check_circle_rounded : Icons.print_outlined,
            size: 19,
            color: selected ? PosTheme.accentViolet : PosTheme.mutedInkOf(context),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w800,
                          color: PosTheme.inkOf(context),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                      decoration: BoxDecoration(
                        color: online ? PosTheme.emeraldBg : PosTheme.amberBg,
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        online ? 'Online' : 'Offline',
                        style: TextStyle(
                          fontSize: 9.5,
                          fontWeight: FontWeight.w800,
                          color: online ? PosTheme.emerald : PosTheme.amber,
                        ),
                      ),
                    ),
                  ],
                ),
                Text(
                  detail,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.2, color: PosTheme.mutedInkOf(context)),
                ),
                if (badgeLabel != null) ...[
                  const SizedBox(height: 4),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                    decoration: BoxDecoration(
                      color: PosTheme.accentViolet.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      badgeLabel,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 10,
                        fontWeight: FontWeight.w700,
                        color: PosTheme.accentViolet,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 6),
          if (!selected)
            OutlinedButton(
              onPressed: onSelect,
              style: OutlinedButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                minimumSize: const Size(0, 34),
                visualDensity: VisualDensity.standard,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
              child: const Text('Select', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
            )
          else
            OutlinedButton(
              onPressed: _busyAction ? null : onTestPrint,
              style: OutlinedButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                minimumSize: const Size(0, 34),
                visualDensity: VisualDensity.standard,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
              child: const Text('Test print', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
            ),
        ],
      ),
    );
  }

  Widget _optionToggleCard({
    required String title,
    required String subtitle,
    required bool value,
    required ValueChanged<bool> onChanged,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: PosTheme.borderOf(context)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                const SizedBox(height: 1.5),
                Text(
                  subtitle,
                  style: TextStyle(
                    fontSize: 11.3,
                    color: PosTheme.mutedInkOf(context),
                    height: 1.25,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Switch(
            value: value,
            activeThumbColor: PosTheme.accentViolet,
            onChanged: onChanged,
          ),
        ],
      ),
    );
  }
}
