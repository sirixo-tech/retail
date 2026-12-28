import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../services/cfd_service.dart';
import '../../services/hardware_registry.dart';
import '../../services/hardware_transport.dart';
import '../../services/lan_discovery_service.dart';
import '../../services/printer_service.dart';
import '../../services/scale_service.dart';

/// Compact System Status Popup modeled on Reference Image 5 in Console Purple:
///  - Header: `System Status` + live subtitle (`All systems connected` / `One or more devices need attention`)
///  - Clean 6 status rows:
///     1. Internet (`Connected` / `Offline`)
///     2. Printer (`Connected` / `Not Connected` + chevron `>` opening Printer Setup Popup directly!)
///     3. QR Display / Customer Screen (CFD) (`Connected` / `Not Connected` + Open/Test)
///     4. Barcode Scanner (`Armed` / `Connected` + Test)
///     5. Weighing Scale (`Connected` / `Standby` + Connect/Weigh)
///     6. Cash Drawer (`Ready via Printer` / `No Printer` + Kick)
///  - Bottom bar: `Refresh` (re-scans real native hardware!) + Console Purple `Close` button.
class DeviceStatusModal extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final PosPrinterConfig config;
  final bool isOnline;
  final PosTenderFlags tenderFlags;
  final VoidCallback onOpenPrinterSetup;
  final VoidCallback onOpenWeighingStation;
  final VoidCallback onOpenCustomerDisplay;

  const DeviceStatusModal({
    super.key,
    required this.api,
    required this.session,
    required this.config,
    this.isOnline = true,
    required this.tenderFlags,
    required this.onOpenPrinterSetup,
    required this.onOpenWeighingStation,
    required this.onOpenCustomerDisplay,
  });

  @override
  State<DeviceStatusModal> createState() => _DeviceStatusModalState();
}

class _DeviceStatusModalState extends State<DeviceStatusModal> {
  bool _checking = true;
  bool _printerConnected = false;
  String _printerSubtitle = '';
  EscPosPrinterStatus? _lanStatus;
  String? _actionBanner;
  bool _actionError = false;

  @override
  void initState() {
    super.initState();
    _probeAllDevices();
  }

  Future<void> _probeAllDevices() async {
    setState(() {
      _checking = true;
      _actionBanner = null;
    });

    final telemetry = PosHardwareTelemetry.instance;
    await telemetry.refreshHardwareStatus(includeBluetoothDiscovery: false);

    final driver = PosPrinterService.resolveDirectDriver(widget.config);
    bool printerOk = false;
    String subtitle = widget.config.transportLabel;
    EscPosPrinterStatus? lanSt;

    try {
      if (!widget.config.printingEnabled) {
        printerOk = false;
        subtitle = 'Printing disabled on this register';
      } else if (driver == 'cloud_agent') {
        final printers = await widget.api
            .fetchPrinters(widget.session.storeId)
            .catchError((_) => const <CloudPrinterDto>[]);
        final onlinePrinters = printers.where((p) => p.isOnline).toList();
        printerOk = widget.isOnline && (onlinePrinters.isNotEmpty || printers.isNotEmpty);
        subtitle = onlinePrinters.isNotEmpty
            ? 'Print Agent · ${onlinePrinters.first.name} (${onlinePrinters.length} online)'
            : (printers.isNotEmpty
                ? 'Print Agent · ${printers.first.name} (offline)'
                : (widget.isOnline
                    ? 'Store Print Agent (Cloud Queue)'
                    : 'Offline — reconnect internet for Print Agent'));
      } else if (driver == 'lan_tcp') {
        final host = widget.config.host.trim();
        if (host.isNotEmpty && supportsDirectLanTcp) {
          lanSt = await LanDiscoveryService.probePrinterStatus(
            host,
            port: widget.config.port,
          );
          printerOk = lanSt.isReady || lanSt.reachable;
          subtitle = '$host:${widget.config.port} · ${lanSt.statusLabel}';
        } else {
          subtitle = 'LAN printer IP not configured';
        }
      } else if (driver == 'bluetooth') {
        final bt = telemetry.bluetoothPrinters;
        final configured = widget.config.bluetoothAddress.trim().isNotEmpty ||
            widget.config.bluetoothName.trim().isNotEmpty;
        printerOk = supportsNativeBluetooth && (configured || bt.isNotEmpty);
        subtitle = widget.config.bluetoothName.isNotEmpty
            ? 'Bluetooth · ${widget.config.bluetoothName}'
            : (bt.isNotEmpty
                ? 'Bluetooth · ${bt.first.name}'
                : 'No Bluetooth printer connected');
      } else {
        // USB / System
        final usb = telemetry.usbPrinters;
        final hasOnlineUsb = usb.any((d) => d.connected);
        final selectedName = widget.config.usbDeviceName.trim();
        printerOk = supportsNativeUsb &&
            (hasOnlineUsb || (selectedName.isNotEmpty && usb.isNotEmpty));
        subtitle = selectedName.isNotEmpty
            ? 'USB · $selectedName'
            : (usb.isNotEmpty
                ? 'USB · ${usb.first.name}'
                : (supportsNativeUsb
                    ? 'No USB receipt printer detected'
                    : 'Direct USB requires Windows or Android POS'));
      }
    } catch (_) {}

    if (mounted) {
      setState(() {
        _checking = false;
        _printerConnected = printerOk;
        _printerSubtitle = subtitle;
        _lanStatus = lanSt;
      });
    }
  }

  Future<void> _kickDrawer() async {
    try {
      final msg = await PosPrinterService.kickCashDrawer(
        config: widget.config,
        api: widget.api,
        storeId: widget.session.storeId,
      );
      if (mounted) {
        setState(() {
          _actionError = false;
          _actionBanner = msg;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _actionError = true;
          _actionBanner = e.toString();
        });
      }
    }
  }

  void _testBarcodeScanner() {
    final t = PosHardwareTelemetry.instance;
    setState(() {
      _actionError = false;
      _actionBanner = t.lastScannedCode != null
          ? 'Barcode scanner verified (${t.scanCount} scans) · Last: ${t.lastScannedCode}'
          : 'HID barcode scanner is armed — scan any product barcode on the main screen.';
    });
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<PosScaleState>(
      valueListenable: PosScaleService.instance.state,
      builder: (context, scaleState, _) {
        return ListenableBuilder(
          listenable: Listenable.merge([
            PosHardwareTelemetry.instance,
            PosCfdService.instance.windowActive,
            PosCfdService.instance.nativeSecondaryActive,
          ]),
          builder: (context, _) {
            final telemetry = PosHardwareTelemetry.instance;
            final cfdConnected = PosCfdService.instance.windowActive.value ||
                PosCfdService.instance.nativeSecondaryActive.value ||
                telemetry.hasSecondaryDisplay;
            final scannerConnected = telemetry.hidScanners.isNotEmpty || telemetry.scanCount > 0;
            final allCoreOk = widget.isOnline && _printerConnected;

            return PosGradientModal(
              eyebrow: 'HARDWARE & CONNECTIVITY',
              title: 'System Status',
              subtitle: _checking
                  ? 'Checking connected hardware & network...'
                  : (allCoreOk
                      ? 'All systems connected'
                      : 'One or more devices need attention'),
              icon: allCoreOk ? Icons.verified_rounded : Icons.monitor_heart_outlined,
              maxWidth: 540,
              maxHeight: 680,
              body: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(18, 16, 18, 14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_actionBanner != null) ...[
                      Container(
                        margin: const EdgeInsets.only(bottom: 12),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                        decoration: BoxDecoration(
                          color: _actionError ? PosTheme.roseBg : PosTheme.emeraldBg,
                          borderRadius: BorderRadius.circular(11),
                          border: Border.all(
                            color: _actionError ? PosTheme.roseBorder : PosTheme.emeraldBorder,
                          ),
                        ),
                        child: Text(
                          _actionBanner!,
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: _actionError ? PosTheme.rose : PosTheme.emerald,
                          ),
                        ),
                      ),
                    ],

                    // 1. Internet
                    _statusRow(
                      icon: widget.isOnline ? Icons.wifi_rounded : Icons.wifi_off_rounded,
                      title: 'Internet',
                      detail: widget.isOnline
                          ? 'Cloud sync & online orders live'
                          : 'Offline mode — sales queued locally in SQLite',
                      statusText: widget.isOnline ? 'Connected' : 'Offline',
                      tone: widget.isOnline ? _RowTone.ok : _RowTone.error,
                    ),
                    const SizedBox(height: 9),

                    // 2. Receipt Printer (clickable -> opens Clean Printer Setup Popup directly!)
                    _statusRow(
                      key: const ValueKey('system-status-printer-row'),
                      icon: Icons.print_rounded,
                      title: 'Printer',
                      detail: _checking
                          ? 'Checking USB, LAN & Bluetooth...'
                          : (_lanStatus != null && _lanStatus!.paperOut
                              ? '${widget.config.host}:${widget.config.port} · Paper Out'
                              : _printerSubtitle),
                      statusText: _checking
                          ? 'Checking'
                          : (_printerConnected ? 'Connected' : 'Not Connected'),
                      tone: _checking
                          ? _RowTone.neutral
                          : (_printerConnected ? _RowTone.ok : _RowTone.warn),
                      showChevron: true,
                      onTap: () {
                        Navigator.of(context).pop();
                        widget.onOpenPrinterSetup();
                      },
                    ),
                    const SizedBox(height: 9),

                    // 3. QR Display / Customer Screen (CFD)
                    _statusRow(
                      icon: Icons.connected_tv_rounded,
                      title: 'QR Display / Customer Screen',
                      detail: cfdConnected
                          ? 'Secondary display active & synced'
                          : (widget.tenderFlags.hasDynamicQr
                              ? 'Dynamic UPI QR ready · Tap Open for CFD'
                              : 'Tap Open to launch customer screen'),
                      statusText: cfdConnected ? 'Connected' : 'Not Connected',
                      tone: cfdConnected ? _RowTone.ok : _RowTone.neutral,
                      trailingAction: _miniActionBtn(
                        label: cfdConnected ? 'Test' : 'Open',
                        onTap: () {
                          Navigator.of(context).pop();
                          widget.onOpenCustomerDisplay();
                        },
                      ),
                    ),
                    const SizedBox(height: 9),

                    // 4. Barcode Scanner
                    _statusRow(
                      icon: Icons.qr_code_scanner_rounded,
                      title: 'Barcode Scanner',
                      detail: !widget.config.scannerHidEnabled
                          ? 'Disabled in hardware preferences'
                          : (telemetry.hidScanners.isNotEmpty
                              ? telemetry.hidScanners.first.name
                              : (telemetry.lastScannedCode != null
                                  ? 'Last scan: ${telemetry.lastScannedCode} (${PosFormat.timeShort(telemetry.lastScannedAt?.toUtc().toIso8601String())})'
                                  : 'USB / Bluetooth HID wedge ready')),
                      statusText: !widget.config.scannerHidEnabled
                          ? 'Off'
                          : (scannerConnected ? 'Connected' : 'Armed'),
                      tone: !widget.config.scannerHidEnabled
                          ? _RowTone.warn
                          : _RowTone.ok,
                      trailingAction: _miniActionBtn(
                        label: 'Test',
                        onTap: _testBarcodeScanner,
                      ),
                    ),
                    const SizedBox(height: 9),

                    // 5. Weighing Scale
                    _statusRow(
                      icon: Icons.scale_rounded,
                      title: 'Weighing Scale',
                      detail: scaleState.connected
                          ? '${scaleState.liveWeightKg.toStringAsFixed(3)} kg live · ${scaleState.portLabel ?? scaleState.statusText}'
                          : (telemetry.serialScales.isNotEmpty
                              ? '${telemetry.serialScales.length} serial port(s) found (${telemetry.serialScales.first.id})'
                              : 'Connect USB/COM scale or weigh manually'),
                      statusText: scaleState.connected ? 'Connected' : 'Standby',
                      tone: scaleState.connected ? _RowTone.ok : _RowTone.neutral,
                      trailingAction: _miniActionBtn(
                        label: scaleState.connected ? 'Weigh' : 'Connect',
                        onTap: () async {
                          if (scaleState.connected) {
                            Navigator.of(context).pop();
                            widget.onOpenWeighingStation();
                          } else {
                            await PosScaleService.instance.connect(widget.config);
                            if (mounted) setState(() {});
                          }
                        },
                      ),
                    ),
                    const SizedBox(height: 9),

                    // 6. Cash Drawer
                    _statusRow(
                      icon: Icons.point_of_sale_rounded,
                      title: 'Cash Drawer',
                      detail: _printerConnected
                          ? 'RJ11 kick pulse routed via receipt printer'
                          : 'Connect a receipt printer to kick drawer',
                      statusText: _printerConnected ? 'Ready via Printer' : 'No Printer',
                      tone: _printerConnected ? _RowTone.ok : _RowTone.warn,
                      trailingAction: _miniActionBtn(
                        label: 'Kick',
                        onTap: _kickDrawer,
                      ),
                    ),
                  ],
                ),
              ),
              footer: Row(
                children: [
                  OutlinedButton.icon(
                    onPressed: _checking ? null : _probeAllDevices,
                    icon: _checking
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.refresh_rounded, size: 16),
                    label: const Text('Refresh', style: TextStyle(fontWeight: FontWeight.w700)),
                  ),
                  const Spacer(),
                  ElevatedButton(
                    onPressed: () => Navigator.of(context).pop(),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: PosTheme.accentViolet,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 11),
                    ),
                    child: const Text('Close', style: TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  Widget _miniActionBtn({required String label, required VoidCallback onTap}) {
    return OutlinedButton(
      onPressed: onTap,
      style: OutlinedButton.styleFrom(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        minimumSize: Size.zero,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(9)),
      ),
      child: Text(
        label,
        style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
      ),
    );
  }

  Widget _statusRow({
    Key? key,
    required IconData icon,
    required String title,
    required String detail,
    required String statusText,
    required _RowTone tone,
    bool showChevron = false,
    Widget? trailingAction,
    VoidCallback? onTap,
  }) {
    final dark = PosTheme.isDark(context);
    final (Color accent, Color bg, Color border, IconData badgeIcon) = switch (tone) {
      _RowTone.ok => (
          PosTheme.emerald,
          dark ? PosTheme.emerald.withValues(alpha: 0.16) : PosTheme.emeraldBg,
          dark ? PosTheme.emerald.withValues(alpha: 0.4) : PosTheme.emeraldBorder,
          Icons.check_circle_rounded,
        ),
      _RowTone.warn => (
          PosTheme.amber,
          dark ? PosTheme.amber.withValues(alpha: 0.16) : PosTheme.amberBg,
          dark ? PosTheme.amber.withValues(alpha: 0.4) : PosTheme.amberBorder,
          Icons.warning_amber_rounded,
        ),
      _RowTone.error => (
          PosTheme.rose,
          dark ? PosTheme.rose.withValues(alpha: 0.16) : PosTheme.roseBg,
          dark ? PosTheme.rose.withValues(alpha: 0.4) : PosTheme.roseBorder,
          Icons.cancel_rounded,
        ),
      _RowTone.neutral => (
          PosTheme.mutedInkOf(context),
          PosTheme.mutedSurfaceOf(context),
          PosTheme.borderOf(context),
          Icons.radio_button_unchecked_rounded,
        ),
    };

    final card = Container(
      key: key,
      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 11),
      decoration: BoxDecoration(
        color: PosTheme.surfaceOf(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: onTap != null
              ? PosTheme.accentViolet.withValues(alpha: 0.30)
              : PosTheme.borderOf(context),
        ),
      ),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(11),
            ),
            child: Icon(icon, size: 19, color: accent),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                const SizedBox(height: 1.5),
                Text(
                  detail,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11.5,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3.5),
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: border),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(badgeIcon, size: 12, color: accent),
                const SizedBox(width: 4),
                Text(
                  statusText,
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w800,
                    color: accent,
                  ),
                ),
              ],
            ),
          ),
          if (trailingAction != null) ...[
            const SizedBox(width: 7),
            trailingAction,
          ],
          if (showChevron) ...[
            const SizedBox(width: 4),
            Icon(
              Icons.chevron_right_rounded,
              size: 20,
              color: PosTheme.mutedInkOf(context),
            ),
          ],
        ],
      ),
    );

    if (onTap == null) return card;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: card,
      ),
    );
  }
}

enum _RowTone { ok, warn, error, neutral }
