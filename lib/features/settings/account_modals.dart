import 'package:flutter/material.dart';
import '../../core/brand_config.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../services/app_update_service.dart';
import '../../services/hardware_transport.dart';
import '../../services/printer_service.dart';
import '../../widgets/pos_error_state.dart';

/// OTA App Update Checker & Installer Modal wired to Super Admin `Apps & Updates`
/// (`GET /api/v1/public/apps/check-update`), SHA-256 verification, and `force_update` guard.
class PosCheckUpdateModal extends StatefulWidget {
  final String apiBaseUrl;
  final AppUpdateCheckResult? initialResult;
  final InstalledAppInfo? initialInstalled;

  const PosCheckUpdateModal({
    super.key,
    required this.apiBaseUrl,
    this.initialResult,
    this.initialInstalled,
  });

  /// Presents the OTA update modal with `barrierDismissible: !update.forceUpdate`
  /// (and non-dismissible during live checks so a mandatory update can never be
  /// bypassed by tapping outside the dialog or dragging a mobile bottom sheet).
  static Future<void> show({
    required BuildContext context,
    required String apiBaseUrl,
    AppUpdateCheckResult? update,
    InstalledAppInfo? installed,
  }) {
    final dismissible = update != null ? !update.forceUpdate : false;
    return PosModal.show<void>(
      context: context,
      barrierDismissible: dismissible,
      builder: (_) => PosCheckUpdateModal(
        apiBaseUrl: apiBaseUrl,
        initialResult: update,
        initialInstalled: installed,
      ),
    );
  }

  @override
  State<PosCheckUpdateModal> createState() => _PosCheckUpdateModalState();
}

class _PosCheckUpdateModalState extends State<PosCheckUpdateModal> {
  InstalledAppInfo? _installed;
  AppUpdateCheckResult? _result;
  bool _checking = true;
  bool _downloading = false;
  double _downloadProgress = 0.0;
  String? _error;
  String? _statusNote;

  @override
  void initState() {
    super.initState();
    _installed = widget.initialInstalled;
    if (widget.initialResult != null) {
      _result = widget.initialResult;
      _checking = false;
      if (_installed == null) {
        AppUpdateService.getInstalledAppInfo().then((v) {
          if (mounted) setState(() => _installed = v);
        });
      }
    } else {
      _check();
    }
  }

  Future<void> _check() async {
    setState(() {
      _checking = true;
      _error = null;
      _statusNote = null;
    });
    try {
      final installed = await AppUpdateService.getInstalledAppInfo();
      final res = await AppUpdateService.checkForUpdate(baseUrl: widget.apiBaseUrl);
      if (mounted) {
        setState(() {
          _installed = installed;
          _result = res;
          _checking = false;
        });
      }
    } catch (e) {
      final installed = await AppUpdateService.getInstalledAppInfo();
      if (mounted) {
        setState(() {
          _installed = installed;
          _checking = false;
          _error = 'Unable to reach update server: $e';
        });
      }
    }
  }

  Future<void> _downloadAndInstall() async {
    final res = _result;
    if (res == null || _downloading) return;
    setState(() {
      _downloading = true;
      _downloadProgress = 0.0;
      _error = null;
      _statusNote = 'Downloading installer & verifying SHA-256...';
    });
    try {
      final target = await AppUpdateService.downloadAndLaunchInstaller(
        res,
        baseUrl: widget.apiBaseUrl,
        onProgress: (p) {
          if (mounted) setState(() => _downloadProgress = p);
        },
      );
      if (mounted) {
        setState(() {
          _downloading = false;
          _downloadProgress = 1.0;
          _statusNote = 'Installer verified & launched ($target).';
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _downloading = false;
          _error = humanizePosError(e);
          _statusNote = null;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final forceUpdate = _result?.forceUpdate == true;
    final updateAvailable = _result?.updateAvailable == true;

    final modal = PosGradientModal(
      eyebrow: 'SOFTWARE UPDATES',
      title: forceUpdate ? 'Required Update Available' : 'Check for Updates',
      subtitle: _installed != null
          ? 'Installed v${_installed!.displayVersion} · ${currentPlatformName.toUpperCase()}'
          : 'Checking installed version...',
      icon: Icons.system_update_alt_rounded,
      showCloseButton: !forceUpdate,
      maxWidth: 460,
      maxHeight: 540,
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_checking)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 34),
                child: Column(
                  children: [
                    CircularProgressIndicator(),
                    SizedBox(height: 12),
                    Text('Checking Super Admin release channel...'),
                  ],
                ),
              )
            else ...[
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: updateAvailable ? PosTheme.accentFaintOf(context) : PosTheme.emeraldBgOf(context),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: updateAvailable ? PosTheme.accentSoftOf(context) : PosTheme.emeraldBorderOf(context),
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      updateAvailable
                          ? Icons.new_releases_rounded
                          : Icons.check_circle_rounded,
                      size: 28,
                      color: updateAvailable ? PosTheme.accentViolet : PosTheme.emerald,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            updateAvailable
                                ? 'Version ${_result?.latestVersion ?? ''} is available'
                                : 'You are up to date!',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w800,
                              color: updateAvailable
                                  ? PosTheme.accentViolet
                                  : PosTheme.emerald,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            'Installed: v${_installed?.displayVersion ?? _result?.currentVersion ?? '2.0.0'}'
                            '${_result?.latestVersion != null ? '  ·  Latest: v${_result!.latestVersion}' : ''}',
                            style: TextStyle(
                              fontSize: 11.5,
                              color: PosTheme.mutedInkOf(context),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              if (forceUpdate) ...[
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: PosTheme.roseBgOf(context),
                    borderRadius: BorderRadius.circular(11),
                    border: Border.all(color: PosTheme.roseBorderOf(context)),
                  ),
                  child: const Text(
                    'This update is marked mandatory by your platform administrator. Please install it to continue using POS.',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: PosTheme.rose,
                    ),
                  ),
                ),
              ],
              if (_result != null && _result!.notes.isNotEmpty) ...[
                const SizedBox(height: 14),
                Text(
                  'WHAT\'S NEW',
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.7,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: PosTheme.borderOf(context)),
                  ),
                  child: Text(
                    _result!.notes,
                    style: TextStyle(
                      fontSize: 12.5,
                      height: 1.4,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                ),
              ],
              if (_result?.sha256 != null && _result!.sha256!.isNotEmpty) ...[
                const SizedBox(height: 10),
                Text(
                  'SHA-256 verified release: ${_result!.sha256!.substring(0, _result!.sha256!.length.clamp(0, 18))}…',
                  style: TextStyle(
                    fontSize: 10.5,
                    fontFamily: 'monospace',
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
              ],
              if (_downloading) ...[
                const SizedBox(height: 14),
                LinearProgressIndicator(
                  value: _downloadProgress > 0 ? _downloadProgress : null,
                  color: PosTheme.accentViolet,
                  minHeight: 7,
                  borderRadius: BorderRadius.circular(999),
                ),
                const SizedBox(height: 6),
                Text(
                  'Downloading ${(100 * _downloadProgress).round()}%...',
                  style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                ),
              ],
              if (_statusNote != null) ...[
                const SizedBox(height: 10),
                Text(
                  _statusNote!,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: PosTheme.emerald,
                  ),
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 10),
                PosErrorBanner(message: _error!),
              ],
            ],
          ],
        ),
      ),
      footer: Wrap(
        spacing: 8,
        runSpacing: 8,
        alignment: WrapAlignment.end,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          if (!forceUpdate)
            OutlinedButton.icon(
              onPressed: (_checking || _downloading) ? null : _check,
              icon: const Icon(Icons.refresh_rounded, size: 15),
              label: const Text('Re-check'),
            ),
          if (updateAvailable && (_result?.hasInstallTarget ?? false)) ...[
            if (!forceUpdate)
              TextButton(
                key: const ValueKey('update-later-btn'),
                onPressed: _downloading ? null : () => Navigator.of(context).pop(),
                child: const Text('Later'),
              ),
            ElevatedButton.icon(
              onPressed: _downloading ? null : _downloadAndInstall,
              icon: const Icon(Icons.download_rounded, size: 16),
              label: Text(
                _downloading ? 'Installing...' : 'Download & Install',
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
            ),
          ] else if (!forceUpdate)
            ElevatedButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Close'),
            ),
        ],
      ),
    );

    return PopScope(canPop: !forceUpdate, child: modal);
  }
}

/// Clean About POS Modal backed by real `package_info_plus` metadata.
class PosAboutModal extends StatefulWidget {
  final PosSession session;
  final PosPrinterConfig printerConfig;

  const PosAboutModal({
    super.key,
    required this.session,
    required this.printerConfig,
  });

  @override
  State<PosAboutModal> createState() => _PosAboutModalState();
}

class _PosAboutModalState extends State<PosAboutModal> {
  InstalledAppInfo? _info;

  @override
  void initState() {
    super.initState();
    AppUpdateService.getInstalledAppInfo().then((v) {
      if (mounted) setState(() => _info = v);
    });
  }

  @override
  Widget build(BuildContext context) {
    final driver = PosPrinterService.resolveDirectDriver(widget.printerConfig);

    return PosGradientModal(
      eyebrow: 'SELFX RETAIL POS',
      title: 'About ${BrandConfig.appName}',
      subtitle: _info != null ? 'Version ${_info!.displayVersion}' : 'Loading build info...',
      icon: Icons.info_outline_rounded,
      maxWidth: 460,
      maxHeight: 540,
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _row('Application', _info?.appName ?? BrandConfig.appName),
            _row('Version / Build', _info?.displayVersion ?? '2.0.0+1'),
            _row('Package ID', _info?.packageName ?? 'com.selfx.pos.pos_app'),
            _row('Runtime Platform', currentPlatformName.toUpperCase()),
            const Divider(height: 20),
            _row('Store / Branch', widget.session.storeName),
            _row(
              'Terminal',
              widget.session.terminalCode != null
                  ? '${widget.session.terminalName ?? 'POS'} (${widget.session.terminalCode})'
                  : 'Direct Staff Session',
            ),
            if (widget.session.terminalId != null && widget.session.terminalId!.isNotEmpty)
              _row('Terminal ID', widget.session.terminalId!),
            _row('API Server', widget.session.baseUrl),
            _row('Active Printer Driver', '${driver.toUpperCase()} (${widget.printerConfig.paperMm}mm)'),
            const Divider(height: 20),
            Text(
              'SelfX Retail Point of Sale — Offline-first billing, direct ESC/POS thermal printing, GST compliance & live inventory sync.',
              style: TextStyle(
                fontSize: 11.8,
                color: PosTheme.mutedInkOf(context),
                height: 1.4,
              ),
            ),
          ],
        ),
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          ElevatedButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  Widget _row(String k, String v) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 138,
            child: Text(
              k,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: PosTheme.mutedInkOf(context),
              ),
            ),
          ),
          Expanded(
            child: Text(
              v,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
                color: PosTheme.inkOf(context),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
