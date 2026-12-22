import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../services/boot_autostart_service.dart';
import 'account_modals.dart';
import 'sounds_settings_drawer.dart';

/// Opens the sleek Right Slide-Over POS Settings Menu Panel.
Future<void> showPosSettingsDrawer({
  required BuildContext context,
  required PosSession session,
  required PosPrinterConfig config,
  required bool isOnline,
  required int cachedSkuCount,
  required int pendingOfflineCount,
  String? lastSyncIso,
  PosAppearanceConfig? appearanceConfig,
  PosSecurityConfig? securityConfig,
  required ValueChanged<PosPrinterConfig> onConfigUpdated,
  required VoidCallback onToggleTheme,
  required VoidCallback onOpenPrinterSetup,
  required VoidCallback onOpenConnectedDevices,
  required VoidCallback onOpenCustomerDisplay,
  VoidCallback? onOpenAppearance,
  VoidCallback? onOpenSecurity,
  VoidCallback? onOpenAdministration,
  required VoidCallback onSwitchWorkspace,
  required VoidCallback onSignOut,
  Future<void> Function()? onUnpairTerminal,
}) {
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Close Settings',
    barrierColor: Colors.black.withValues(alpha: 0.38),
    transitionDuration: const Duration(milliseconds: 240),
    pageBuilder: (ctx, _, _) => Align(
      alignment: Alignment.centerRight,
      child: PosSettingsScreen(
        session: session,
        config: config,
        isOnline: isOnline,
        cachedSkuCount: cachedSkuCount,
        pendingOfflineCount: pendingOfflineCount,
        lastSyncIso: lastSyncIso,
        appearanceConfig: appearanceConfig,
        securityConfig: securityConfig,
        onConfigUpdated: onConfigUpdated,
        onToggleTheme: onToggleTheme,
        onOpenPrinterSetup: onOpenPrinterSetup,
        onOpenConnectedDevices: onOpenConnectedDevices,
        onOpenCustomerDisplay: onOpenCustomerDisplay,
        onOpenAppearance: onOpenAppearance,
        onOpenSecurity: onOpenSecurity,
        onOpenAdministration: onOpenAdministration,
        onSwitchWorkspace: onSwitchWorkspace,
        onSignOut: onSignOut,
        onUnpairTerminal: onUnpairTerminal,
      ),
    ),
    transitionBuilder: (ctx, anim, _, child) {
      final offset = Tween<Offset>(
        begin: const Offset(1, 0),
        end: Offset.zero,
      ).animate(CurvedAnimation(parent: anim, curve: Curves.easeOutCubic));
      return SlideTransition(position: offset, child: child);
    },
  );
}

/// Restructured Right-Side POS Settings Menu Panel:
/// Clean grouped entry points opening dedicated focused panels/popups/screens:
///  1. Sounds, Audio & Alerts -> Dedicated Right-Side Sound Panel
///  2. Printer Setup -> Clean USB / LAN / Bluetooth Printer Setup Popup (Image 4)
///  3. Appearance -> Theme Mode + Categories Layout (Left/Top) + 4 Product Card Styles
///  4. Security -> Lock Register (Hard Lock), Auto Lock (Web-synced), Change POS PIN
///  5. Administration -> Full Retail Administration Screen (Image 6, Q4 = Option A)
///  6. Account -> Check for Updates, Auto-start on Boot, About, Staff RBAC, Unpair & Sign Out
class PosSettingsScreen extends StatefulWidget {
  final PosSession session;
  final PosPrinterConfig config;
  final bool isOnline;
  final int cachedSkuCount;
  final int pendingOfflineCount;
  final String? lastSyncIso;
  final PosAppearanceConfig? appearanceConfig;
  final PosSecurityConfig? securityConfig;
  final ValueChanged<PosPrinterConfig> onConfigUpdated;
  final VoidCallback onToggleTheme;
  final VoidCallback onOpenPrinterSetup;
  final VoidCallback onOpenConnectedDevices;
  final VoidCallback? onOpenCustomerDisplay;
  final VoidCallback? onOpenAppearance;
  final VoidCallback? onOpenSecurity;
  final VoidCallback? onOpenAdministration;
  final VoidCallback onSwitchWorkspace;
  final VoidCallback onSignOut;
  final Future<void> Function()? onUnpairTerminal;

  const PosSettingsScreen({
    super.key,
    required this.session,
    required this.config,
    required this.isOnline,
    required this.cachedSkuCount,
    required this.pendingOfflineCount,
    this.lastSyncIso,
    this.appearanceConfig,
    this.securityConfig,
    required this.onConfigUpdated,
    required this.onToggleTheme,
    required this.onOpenPrinterSetup,
    required this.onOpenConnectedDevices,
    this.onOpenCustomerDisplay,
    this.onOpenAppearance,
    this.onOpenSecurity,
    this.onOpenAdministration,
    required this.onSwitchWorkspace,
    required this.onSignOut,
    this.onUnpairTerminal,
  });

  @override
  State<PosSettingsScreen> createState() => _PosSettingsScreenState();
}

class _PosSettingsScreenState extends State<PosSettingsScreen> {
  late PosPrinterConfig _cfg;
  bool _unpairing = false;
  bool _autoStartEnabled = false;
  bool _togglingAutoStart = false;

  @override
  void initState() {
    super.initState();
    _cfg = widget.config;
    _loadAutoStart();
  }

  Future<void> _loadAutoStart() async {
    final enabled = await BootAutoStartService.isEnabled();
    if (mounted) setState(() => _autoStartEnabled = enabled);
  }

  Future<void> _setAutoStart(bool nextVal) async {
    if (_togglingAutoStart) return;
    setState(() => _togglingAutoStart = true);
    try {
      final effective = await BootAutoStartService.setEnabled(nextVal);
      if (mounted) {
        setState(() {
          _autoStartEnabled = effective;
          _togglingAutoStart = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => _togglingAutoStart = false);
        PosToast.error('Unable to update Auto-start on Boot: $e');
      }
    }
  }

  Future<void> _openSoundsPanel() async {
    await showSoundsSettingsDrawer(
      context: context,
      config: _cfg,
      onConfigUpdated: (next) {
        if (mounted) setState(() => _cfg = next);
        widget.onConfigUpdated(next);
      },
    );
  }

  Future<void> _openCheckUpdates() async {
    await showDialog<void>(
      context: context,
      barrierDismissible: true,
      builder: (_) => PosCheckUpdateModal(apiBaseUrl: widget.session.baseUrl),
    );
  }

  Future<void> _openAbout() async {
    await showDialog<void>(
      context: context,
      builder: (_) => PosAboutModal(
        session: widget.session,
        printerConfig: _cfg,
      ),
    );
  }

  Future<void> _confirmUnpairTerminal() async {
    if (_unpairing || widget.onUnpairTerminal == null) return;
    final termLabel =
        widget.session.terminalName ?? widget.session.terminalCode ?? 'this terminal';
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => PosGradientModal(
        eyebrow: 'TERMINAL PAIRING',
        title: 'Unpair Terminal?',
        subtitle: 'Disconnect $termLabel from Store Console',
        icon: Icons.link_off_rounded,
        maxWidth: 420,
        maxHeight: 300,
        onClose: () => Navigator.of(ctx).pop(false),
        body: Padding(
          padding: const EdgeInsets.all(20),
          child: Text(
            'This device will report Disconnected from App to Store Console (/pos-terminals) and clear the local terminal session. You can pair again anytime with a 6-digit code.',
            style: TextStyle(fontSize: 13, height: 1.45, color: PosTheme.inkOf(ctx)),
          ),
        ),
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel'),
            ),
            const SizedBox(width: 8),
            ElevatedButton.icon(
              onPressed: () => Navigator.of(ctx).pop(true),
              style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
              icon: const Icon(Icons.link_off_rounded, size: 16),
              label: const Text('Unpair Terminal'),
            ),
          ],
        ),
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _unpairing = true);
    try {
      await widget.onUnpairTerminal!();
    } finally {
      if (mounted) setState(() => _unpairing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = widget.session.user;
    final screenW = MediaQuery.of(context).size.width;
    final panelWidth = screenW >= 520 ? 440.0 : screenW * 0.94;
    final appearance = widget.appearanceConfig ?? const PosAppearanceConfig();
    final security = widget.securityConfig ?? const PosSecurityConfig();

    final appearanceSummary =
        '${appearance.themePreference.name[0].toUpperCase()}${appearance.themePreference.name.substring(1)} · '
        '${appearance.categoryLayout == PosCategoryLayout.left ? 'Left Rail' : 'Top Chips'}';

    final securitySummary = security.autoLockEnabled
        ? 'Auto Lock ON (${security.autoLockMinutes} min)'
        : 'PIN lock & Auto Lock settings';

    return Material(
      color: PosTheme.canvasOf(context),
      elevation: 24,
      child: SizedBox(
        width: panelWidth,
        height: double.infinity,
        child: SafeArea(
          child: Column(
            children: [
              // Console Purple Gradient Header
              DecoratedBox(
                decoration: const BoxDecoration(gradient: PosTheme.drawerHeaderGradient),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(18, 16, 14, 16),
                  child: Row(
                    children: [
                      Container(
                        width: 38,
                        height: 38,
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.16),
                          borderRadius: BorderRadius.circular(11),
                          border: Border.all(color: Colors.white.withValues(alpha: 0.24)),
                        ),
                        child: const Icon(Icons.settings_rounded, color: Colors.white, size: 19),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'POS SETTINGS',
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: 0.84),
                                fontSize: 10,
                                fontWeight: FontWeight.w800,
                                letterSpacing: 0.8,
                              ),
                            ),
                            const Text(
                              'POS Settings & Preferences',
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            Text(
                              '${widget.session.storeName}${widget.session.terminalCode != null ? ' · Terminal ${widget.session.terminalCode}' : ''}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: 0.84),
                                fontSize: 11.5,
                              ),
                            ),
                          ],
                        ),
                      ),
                      Material(
                        color: Colors.transparent,
                        child: InkWell(
                          onTap: () => Navigator.of(context).pop(),
                          borderRadius: BorderRadius.circular(999),
                          child: Container(
                            width: 34,
                            height: 34,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: Colors.white.withValues(alpha: 0.16),
                              border: Border.all(color: Colors.white.withValues(alpha: 0.24)),
                            ),
                            child: const Icon(Icons.close_rounded, color: Colors.white, size: 17),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),

              // Clean Grouped Settings Menu Body
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    _groupLabel('REGISTER & PREFERENCES'),
                    const SizedBox(height: 8),
                    _menuGroupCard([
                      _menuEntry(
                        key: const ValueKey('settings-entry-sounds'),
                        icon: Icons.volume_up_rounded,
                        iconColor: PosTheme.accentViolet,
                        title: 'Sounds, Audio & Alerts',
                        subtitle: _cfg.soundEnabled
                            ? 'Audio ON · ${(_cfg.soundVolume * 100).round()}% volume'
                            : 'Muted',
                        onTap: _openSoundsPanel,
                      ),
                      _menuEntry(
                        key: const ValueKey('settings-entry-printer'),
                        icon: Icons.print_rounded,
                        iconColor: PosTheme.emerald,
                        title: 'Printer Setup',
                        subtitle: _cfg.transportLabel,
                        onTap: () {
                          Navigator.of(context).pop();
                          widget.onOpenPrinterSetup();
                        },
                      ),
                      _menuEntry(
                        key: const ValueKey('settings-entry-appearance'),
                        icon: Icons.palette_outlined,
                        iconColor: PosTheme.sky,
                        title: 'Appearance',
                        subtitle: appearanceSummary,
                        onTap: () {
                          if (widget.onOpenAppearance != null) {
                            Navigator.of(context).pop();
                            widget.onOpenAppearance!();
                          } else {
                            widget.onToggleTheme();
                          }
                        },
                      ),
                      _menuEntry(
                        key: const ValueKey('settings-entry-security'),
                        icon: Icons.shield_outlined,
                        iconColor: PosTheme.amber,
                        title: 'Security',
                        subtitle: securitySummary,
                        onTap: () {
                          if (widget.onOpenSecurity != null) {
                            Navigator.of(context).pop();
                            widget.onOpenSecurity!();
                          }
                        },
                      ),
                      _menuEntry(
                        key: const ValueKey('settings-entry-administration'),
                        icon: Icons.admin_panel_settings_outlined,
                        iconColor: PosTheme.heroPurple,
                        title: 'Administration',
                        subtitle: 'Store hours, billing, coupons, catalog & khata',
                        onTap: () {
                          if (widget.onOpenAdministration != null) {
                            Navigator.of(context).pop();
                            widget.onOpenAdministration!();
                          }
                        },
                      ),
                    ]),

                    const SizedBox(height: 16),
                    _groupLabel('HARDWARE & DISPLAYS'),
                    const SizedBox(height: 8),
                    _menuGroupCard([
                      _menuEntry(
                        icon: Icons.monitor_heart_outlined,
                        iconColor: widget.isOnline ? PosTheme.emerald : PosTheme.amber,
                        title: 'System Status',
                        subtitle: widget.isOnline
                            ? 'Online · ${widget.cachedSkuCount} SKUs · ${widget.lastSyncIso != null ? PosFormat.timeShort(widget.lastSyncIso) : 'Live'}'
                            : 'Offline · ${widget.pendingOfflineCount} queued',
                        onTap: () {
                          Navigator.of(context).pop();
                          widget.onOpenConnectedDevices();
                        },
                      ),
                      if (widget.onOpenCustomerDisplay != null)
                        _menuEntry(
                          icon: Icons.connected_tv_rounded,
                          iconColor: PosTheme.accentViolet,
                          title: 'Customer Screen',
                          subtitle: 'Open secondary customer-facing display (CFD)',
                          onTap: () {
                            Navigator.of(context).pop();
                            widget.onOpenCustomerDisplay!();
                          },
                        ),
                    ]),

                    const SizedBox(height: 16),
                    _groupLabel('ACCOUNT'),
                    const SizedBox(height: 8),
                    _menuGroupCard([
                      _menuEntry(
                        key: const ValueKey('settings-entry-updates'),
                        icon: Icons.system_update_alt_rounded,
                        iconColor: PosTheme.accentViolet,
                        title: 'Check for Updates',
                        subtitle: 'Check Super Admin release channel & install OTA',
                        onTap: _openCheckUpdates,
                      ),
                      // Auto-start on Boot Live Toggle
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                        child: Row(
                          children: [
                            Container(
                              width: 36,
                              height: 36,
                              decoration: BoxDecoration(
                                color: PosTheme.emerald.withValues(alpha: 0.12),
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: const Icon(
                                Icons.power_settings_new_rounded,
                                size: 18,
                                color: PosTheme.emerald,
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Auto-start on Boot',
                                    style: TextStyle(
                                      fontSize: 13.5,
                                      fontWeight: FontWeight.w700,
                                      color: PosTheme.inkOf(context),
                                    ),
                                  ),
                                  Text(
                                    BootAutoStartService.isSupported
                                        ? BootAutoStartService.platformDescription
                                        : 'Available on Windows & Android registers',
                                    style: TextStyle(
                                      fontSize: 11,
                                      color: PosTheme.mutedInkOf(context),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            Switch(
                              key: const ValueKey('settings-autostart-switch'),
                              value: _autoStartEnabled,
                              activeThumbColor: PosTheme.accentViolet,
                              onChanged: (BootAutoStartService.isSupported && !_togglingAutoStart)
                                  ? _setAutoStart
                                  : null,
                            ),
                          ],
                        ),
                      ),
                      _menuEntry(
                        key: const ValueKey('settings-entry-about'),
                        icon: Icons.info_outline_rounded,
                        iconColor: PosTheme.sky,
                        title: 'About',
                        subtitle: 'App version, terminal ID, server & SelfX Retail info',
                        onTap: _openAbout,
                      ),
                    ]),

                    // Paired Terminal Unpair Card
                    if (widget.session.terminalId != null &&
                        widget.session.terminalId!.isNotEmpty &&
                        widget.onUnpairTerminal != null) ...[
                      const SizedBox(height: 16),
                      _groupLabel('PAIRED TERMINAL'),
                      const SizedBox(height: 8),
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: PosTheme.surfaceOf(context),
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: PosTheme.borderOf(context)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Row(
                              children: [
                                const Icon(Icons.point_of_sale_rounded,
                                    size: 18, color: PosTheme.emerald),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    '${widget.session.terminalName ?? 'POS Terminal'} (${widget.session.terminalCode ?? 'T1'})',
                                    style: TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w800,
                                      color: PosTheme.inkOf(context),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            OutlinedButton.icon(
                              key: const ValueKey('settings-unpair-terminal-btn'),
                              onPressed: _unpairing ? null : _confirmUnpairTerminal,
                              icon: _unpairing
                                  ? const SizedBox(
                                      width: 14,
                                      height: 14,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        color: PosTheme.rose,
                                      ),
                                    )
                                  : const Icon(Icons.link_off_rounded,
                                      size: 15, color: PosTheme.rose),
                              label: Text(
                                _unpairing ? 'Disconnecting...' : 'Unpair Terminal',
                                style: const TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w700,
                                  color: PosTheme.rose,
                                ),
                              ),
                              style: OutlinedButton.styleFrom(
                                side: const BorderSide(color: PosTheme.roseBorder),
                                backgroundColor: PosTheme.roseBg.withValues(alpha: 0.45),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],

                    const SizedBox(height: 16),
                    _groupLabel('ACTIVE STAFF & PERMISSIONS'),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: PosTheme.surfaceOf(context),
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: PosTheme.borderOf(context)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${user.name} (${user.role.toUpperCase()})',
                            style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w800,
                              color: PosTheme.inkOf(context),
                            ),
                          ),
                          if (user.email.isNotEmpty)
                            Text(
                              user.email,
                              style: TextStyle(
                                fontSize: 11.5,
                                color: PosTheme.mutedInkOf(context),
                              ),
                            ),
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: user.isOwner || user.permissions.contains('*')
                                ? const [
                                    Chip(
                                      label: Text(
                                        'Full Owner Access (*)',
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                      visualDensity: VisualDensity.compact,
                                    ),
                                  ]
                                : user.permissions
                                    .map(
                                      (p) => Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 8,
                                          vertical: 3,
                                        ),
                                        decoration: BoxDecoration(
                                          color: PosTheme.mutedSurfaceOf(context),
                                          borderRadius: BorderRadius.circular(7),
                                          border: Border.all(
                                            color: PosTheme.borderOf(context),
                                          ),
                                        ),
                                        child: Text(
                                          p,
                                          style: const TextStyle(
                                            fontSize: 10.5,
                                            fontFamily: 'monospace',
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                      ),
                                    )
                                    .toList(),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),

              // Sticky Bottom Actions
              Container(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
                decoration: BoxDecoration(
                  color: PosTheme.surfaceOf(context),
                  border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: widget.onSwitchWorkspace,
                        icon: const Icon(Icons.apps_rounded, size: 15),
                        label: const Text(
                          'Workspaces',
                          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: widget.onSignOut,
                        icon: const Icon(Icons.logout_rounded, size: 15, color: PosTheme.rose),
                        label: const Text(
                          'Sign Out',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: PosTheme.rose,
                          ),
                        ),
                        style: OutlinedButton.styleFrom(
                          side: const BorderSide(color: PosTheme.roseBorder),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _groupLabel(String label) {
    return Text(
      label,
      style: TextStyle(
        fontSize: 10.5,
        fontWeight: FontWeight.w800,
        letterSpacing: 0.85,
        color: PosTheme.mutedInkOf(context),
      ),
    );
  }

  Widget _menuGroupCard(List<Widget> rows) {
    final separated = <Widget>[];
    for (var i = 0; i < rows.length; i++) {
      if (i > 0) {
        separated.add(Divider(height: 1, color: PosTheme.borderOf(context)));
      }
      separated.add(rows[i]);
    }
    return Material(
      color: PosTheme.surfaceOf(context),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: PosTheme.borderOf(context)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(children: separated),
    );
  }

  Widget _menuEntry({
    Key? key,
    required IconData icon,
    required Color iconColor,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
  }) {
    final dark = PosTheme.isDark(context);
    return InkWell(
      key: key,
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        child: Row(
          children: [
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(
                color: iconColor.withValues(alpha: dark ? 0.2 : 0.12),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(icon, size: 18, color: iconColor),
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
                      fontWeight: FontWeight.w700,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  const SizedBox(height: 1),
                  Text(
                    subtitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11.2,
                      color: PosTheme.mutedInkOf(context),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            Icon(
              Icons.chevron_right_rounded,
              size: 19,
              color: PosTheme.mutedInkOf(context),
            ),
          ],
        ),
      ),
    );
  }
}
