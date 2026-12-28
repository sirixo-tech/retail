import 'package:flutter/material.dart';
import '../../../core/models.dart';
import '../../../core/theme.dart';
import '../../../services/cfd_service.dart';
import '../../../services/hardware_registry.dart';
import '../../../services/scale_service.dart';
import '../state/pos_workspace_controller.dart';

/// Dedicated `< 600 dp` Mobile Operational Hub ("More" tab — `F-44`):
/// Ensures 100% of desktop header & settings capabilities are reachable on phones
/// with clean grouped cards and `>= 48 dp` thumb targets.
class PosMobileMoreTab extends StatelessWidget {
  final PosWorkspaceController controller;
  final PosWorkspaceActions actions;

  const PosMobileMoreTab({
    super.key,
    required this.controller,
    required this.actions,
  });

  @override
  Widget build(BuildContext context) {
    final user = controller.session.user;
    final dark = PosTheme.isDark(context);
    final isShiftOpen = controller.activeShift != null;
    final canShift = user.canAny(const ['pos.shift', 'pos.sell']);
    final canOrders =
        user.canAny(const ['orders.view', 'orders.manage', 'pos.sell']);
    final canProducts = user.canAny(const ['catalog.manage', 'catalog.view']);
    final canReports =
        user.canAny(const ['reports.view', 'pos.shift', 'pos.sell']);
    final canFullReports = user.can('reports.view');
    final canInventory = user.canAny(kInventoryHubPermissions);
    final canHardware = user.canAny(
      const ['settings.printer', 'devices.terminals', 'pos.sell'],
    );
    final hasTerminal = controller.session.terminalId != null &&
        controller.session.terminalId!.isNotEmpty;

    return ListView(
      key: const Key('pos-mobile-more-tab'),
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 24),
      children: [
        // Cashier & Register Shift Hero Card
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      gradient: PosTheme.brandGradient,
                      borderRadius: BorderRadius.circular(13),
                    ),
                    child: Center(
                      child: Text(
                        user.name.trim().isNotEmpty
                            ? user.name.trim()[0].toUpperCase()
                            : 'C',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 18,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          user.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        Text(
                          '${user.role.toUpperCase()} · ${controller.storeDisplayName}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                            color: PosTheme.mutedInkOf(context),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              if (canShift) ...[
                const SizedBox(height: 12),
                Material(
                  color: Colors.transparent,
                  child: InkWell(
                    key: const Key('mobile-more-shift-card'),
                    onTap: actions.onOpenShiftModal,
                    borderRadius: BorderRadius.circular(14),
                    child: Container(
                      constraints: const BoxConstraints(minHeight: 52),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 11,
                      ),
                      decoration: BoxDecoration(
                        gradient: isShiftOpen ? null : PosTheme.brandGradient,
                        color: isShiftOpen
                            ? (dark
                                ? PosTheme.emerald.withValues(alpha: 0.2)
                                : PosTheme.emeraldBg)
                            : null,
                        borderRadius: BorderRadius.circular(14),
                        border: isShiftOpen
                            ? Border.all(
                                color: dark
                                    ? PosTheme.emeraldBright
                                        .withValues(alpha: 0.45)
                                    : PosTheme.emeraldBorder,
                              )
                            : null,
                      ),
                      child: Row(
                        children: [
                          Icon(
                            isShiftOpen
                                ? Icons.point_of_sale_rounded
                                : Icons.play_arrow_rounded,
                            color: isShiftOpen
                                ? PosTheme.emerald
                                : Colors.white,
                            size: 22,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  isShiftOpen
                                      ? 'Register Shift Open'
                                      : 'Open Register Shift',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w800,
                                    color: isShiftOpen
                                        ? (dark
                                            ? const Color(0xFF6EE7B7)
                                            : const Color(0xFF065F46))
                                        : Colors.white,
                                  ),
                                ),
                                Text(
                                  isShiftOpen
                                      ? 'Tap for cash summary, cash in/out or close shift'
                                      : 'Start shift with opening cash float before billing',
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    color: isShiftOpen
                                        ? PosTheme.mutedInkOf(context)
                                        : Colors.white.withValues(alpha: 0.88),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Icon(
                            Icons.chevron_right_rounded,
                            color: isShiftOpen
                                ? PosTheme.emerald
                                : Colors.white,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),

        const SizedBox(height: 14),
        _sectionHeader(context, 'STORE OPERATIONS'),
        _menuGroup(
          context,
          children: [
            _menuTile(
              context,
              key: const Key('mobile-more-reprint'),
              icon: Icons.receipt_outlined,
              iconColor: PosTheme.accentViolet,
              title: 'Reprint Last Receipt',
              subtitle: controller.hasLastReceiptToReprint
                  ? 'Reprint last completed bill from this register'
                  : 'Available after completing a bill',
              onTap: actions.onReprintLastReceipt,
            ),
            if (canOrders && controller.session.isFeatureEnabled('orders.store_display'))
              _menuTile(
                context,
                key: const Key('mobile-more-store-display'),
                icon: Icons.tv_rounded,
                iconColor: PosTheme.sky,
                title: 'Store Display & Fulfillment',
                subtitle: 'Live online & kiosk order packing board',
                badgeCount: controller.activeOrdersCount,
                onTap: actions.onOpenStoreDisplay,
              ),
            if (canProducts)
              _menuTile(
                context,
                key: const Key('mobile-more-products'),
                icon: Icons.inventory_2_outlined,
                iconColor: PosTheme.emerald,
                title: 'Products & Catalog',
                subtitle: '${controller.catalog.length} SKUs synced',
                onTap: actions.onOpenProducts,
              ),
            if (canReports)
              _menuTile(
                context,
                key: const Key('mobile-more-reports'),
                icon: Icons.bar_chart_rounded,
                iconColor: PosTheme.amber,
                title: canFullReports
                    ? 'Reports & Analytics'
                    : 'Z-Report & Print Reports',
                subtitle: canFullReports
                    ? 'Sales, P&L, Stock, Expiry, GST, Tally & AI Reports'
                    : 'Sales summary, GST & shift thermal reports',
                onTap: actions.onOpenReports,
              ),
            if (canInventory && actions.onOpenInventory != null)
              _menuTile(
                context,
                key: const Key('mobile-more-inventory'),
                icon: Icons.warehouse_outlined,
                iconColor: PosTheme.sky,
                title: 'Inventory Management',
                subtitle: 'Stock ledger, adjustments, transfers & purchase orders',
                onTap: actions.onOpenInventory!,
              ),
            _menuTile(
              context,
              key: const Key('mobile-more-admin'),
              icon: Icons.admin_panel_settings_outlined,
              iconColor: PosTheme.accentViolet,
              title: 'Store Administration',
              subtitle: 'Hours, billing, coupons & popular',
              onTap: actions.onOpenAdministration,
            ),
          ],
        ),

        const SizedBox(height: 14),
        _sectionHeader(context, 'HARDWARE & SYNC'),
        _menuGroup(
          context,
          children: [
            if (canHardware) ...[
              _menuTile(
                context,
                key: const Key('mobile-more-printers'),
                icon: Icons.print_outlined,
                iconColor: controller.isPrinterReady
                    ? PosTheme.emerald
                    : PosTheme.amber,
                title: 'Printers & Receipt Setup',
                subtitle: controller.isPrinterReady
                    ? 'Printer configured & ready'
                    : 'Configure USB, Bluetooth, LAN or Cloud printer',
                onTap: actions.onOpenHardwareHub,
              ),
              _menuTile(
                context,
                key: const Key('mobile-more-devices'),
                icon: Icons.devices_other_rounded,
                iconColor: PosTheme.sky,
                title: 'Connected Devices & Status',
                subtitle: 'Inspect printer, scanner & gateway telemetry',
                onTap: actions.onOpenConnectedDevices,
              ),
            ],
            ValueListenableBuilder<PosScaleState>(
              valueListenable: PosScaleService.instance.state,
              builder: (ctx, scale, _) => _menuTile(
                ctx,
                key: const Key('mobile-more-scale'),
                icon: Icons.scale_outlined,
                iconColor: scale.connected
                    ? PosTheme.emerald
                    : PosTheme.accentViolet,
                title: 'Weighing Scale Station',
                subtitle: scale.connected
                    ? 'Connected · ${scale.liveWeightKg.toStringAsFixed(3)} kg'
                    : 'Weigh items or print EAN-13 weight labels',
                onTap: actions.onOpenWeighDialog,
              ),
            ),
            ValueListenableBuilder<bool>(
              valueListenable: PosCfdService.instance.windowActive,
              builder: (ctx, active, _) => _menuTile(
                ctx,
                key: const Key('mobile-more-cfd'),
                icon: Icons.connected_tv_rounded,
                iconColor: active ? PosTheme.emerald : PosTheme.accentViolet,
                title: 'Customer Display (CFD)',
                subtitle: active
                    ? 'Active on external display'
                    : 'Launch HDMI / USB-C secondary customer screen',
                onTap: actions.onOpenCustomerDisplay,
              ),
            ),
            ListenableBuilder(
              listenable: PosHardwareTelemetry.instance,
              builder: (ctx, _) {
                final pendingTotal = controller.offlineQueue.length +
                    PosHardwareTelemetry.instance.pendingPrintJobsCount;
                return _menuTile(
                  ctx,
                  key: const Key('mobile-more-sync'),
                  icon: controller.isOnline
                      ? Icons.cloud_done_outlined
                      : Icons.cloud_off_rounded,
                  iconColor: !controller.isOnline
                      ? PosTheme.rose
                      : (pendingTotal > 0 ? PosTheme.amber : PosTheme.emerald),
                  title: 'Sync & Offline Queue',
                  subtitle: controller.isOnline
                      ? (pendingTotal > 0
                          ? '$pendingTotal item(s) waiting to sync'
                          : 'Online · All sales synced')
                      : 'Offline · ${controller.offlineQueue.length} sale(s) queued',
                  badgeCount: pendingTotal,
                  onTap: actions.onOpenSyncCenter,
                );
              },
            ),
          ],
        ),

        const SizedBox(height: 14),
        _sectionHeader(context, 'PREFERENCES & SECURITY'),
        _menuGroup(
          context,
          children: [
            _menuTile(
              context,
              key: const Key('mobile-more-notifications'),
              icon: Icons.notifications_none_rounded,
              iconColor: PosTheme.accentViolet,
              title: 'Notifications',
              subtitle: controller.unreadNotificationsCount > 0
                  ? '${controller.unreadNotificationsCount} unread alert(s)'
                  : 'Order & system alerts',
              badgeCount: controller.unreadNotificationsCount,
              onTap: actions.onOpenNotifications,
            ),
            _menuTile(
              context,
              key: const Key('mobile-more-appearance'),
              icon: Icons.palette_outlined,
              iconColor: PosTheme.accentViolet,
              title: 'Appearance & Card Style',
              subtitle: 'Theme, product grid cards & layout',
              onTap: actions.onOpenAppearance,
            ),
            SwitchListTile.adaptive(
              key: const Key('mobile-more-dark-switch'),
              secondary: Icon(
                dark ? Icons.dark_mode_outlined : Icons.light_mode_outlined,
                color: PosTheme.accentViolet,
              ),
              title: Text(
                'Dark Mode',
                style: TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.inkOf(context),
                ),
              ),
              value: dark,
              onChanged: (_) => actions.onToggleTheme(),
            ),
            SwitchListTile.adaptive(
              key: const Key('mobile-more-sound-switch'),
              secondary: Icon(
                controller.printerConfig.soundEnabled
                    ? Icons.volume_up_outlined
                    : Icons.volume_off_outlined,
                color: PosTheme.accentViolet,
              ),
              title: Text(
                'POS Scan & Chime Sounds',
                style: TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.inkOf(context),
                ),
              ),
              value: controller.printerConfig.soundEnabled,
              onChanged: (_) => actions.onToggleSound(),
            ),
            _menuTile(
              context,
              key: const Key('mobile-more-security'),
              icon: Icons.shield_outlined,
              iconColor: PosTheme.emerald,
              title: 'Security & Auto-Lock PIN',
              subtitle: controller.securityConfig.autoLockEnabled
                  ? 'Auto-lock after ${controller.securityConfig.autoLockMinutes}m'
                  : 'Configure cashier PIN & idle auto-lock',
              onTap: actions.onOpenSecurity,
            ),
            _menuTile(
              context,
              key: const Key('mobile-more-settings'),
              icon: Icons.settings_outlined,
              iconColor: PosTheme.mutedInkOf(context),
              title: 'All POS Settings',
              subtitle: 'Full configuration drawer, updates & about',
              onTap: actions.onOpenSettings,
            ),
          ],
        ),

        const SizedBox(height: 14),
        _sectionHeader(context, 'REGISTER & ACCOUNT'),
        _menuGroup(
          context,
          children: [
            _menuTile(
              context,
              key: const Key('mobile-more-lock'),
              icon: Icons.lock_outline_rounded,
              iconColor: PosTheme.amber,
              title: 'Lock Register / Switch Cashier',
              subtitle: 'Require PIN to unlock or change cashier',
              onTap: actions.onLockRegister,
            ),
            _menuTile(
              context,
              key: const Key('mobile-more-workspaces'),
              icon: Icons.home_outlined,
              iconColor: PosTheme.sky,
              title: 'Switch Workspace',
              subtitle: 'Return to Workspace selector',
              onTap: actions.onOpenWorkspaceHome,
            ),
            if (hasTerminal && actions.onUnpairTerminal != null)
              _menuTile(
                context,
                key: const Key('mobile-more-unpair'),
                icon: Icons.link_off_rounded,
                iconColor: PosTheme.rose,
                title: 'Unpair Terminal',
                subtitle: 'Disconnect this register from store',
                destructive: true,
                onTap: actions.onUnpairTerminal!,
              ),
            _menuTile(
              context,
              key: const Key('mobile-more-signout'),
              icon: Icons.logout_rounded,
              iconColor: PosTheme.rose,
              title: 'Sign Out',
              subtitle: 'End POS session on this device',
              destructive: true,
              onTap: actions.onSignOut,
            ),
          ],
        ),
      ],
    );
  }

  Widget _sectionHeader(BuildContext context, String label) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(6, 0, 6, 6),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w800,
          letterSpacing: 0.8,
          color: PosTheme.mutedInkOf(context),
        ),
      ),
    );
  }

  Widget _menuGroup(BuildContext context, {required List<Widget> children}) {
    final interleaved = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      if (i > 0) {
        interleaved.add(
          Divider(
            height: 1,
            indent: 56,
            color: PosTheme.borderOf(context),
          ),
        );
      }
      interleaved.add(children[i]);
    }
    return Material(
      color: PosTheme.surfaceOf(context),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: PosTheme.borderOf(context)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(children: interleaved),
    );
  }

  Widget _menuTile(
    BuildContext context, {
    Key? key,
    required IconData icon,
    required Color iconColor,
    required String title,
    required String subtitle,
    int badgeCount = 0,
    bool destructive = false,
    required VoidCallback onTap,
  }) {
    return ListTile(
      key: key,
      minTileHeight: 56,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
      leading: Container(
        width: 38,
        height: 38,
        decoration: BoxDecoration(
          color: iconColor.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(11),
        ),
        child: Icon(icon, size: 19, color: iconColor),
      ),
      title: Text(
        title,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 13.5,
          fontWeight: FontWeight.w700,
          color: destructive ? PosTheme.rose : PosTheme.inkOf(context),
        ),
      ),
      subtitle: Text(
        subtitle,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 11.5,
          color: PosTheme.mutedInkOf(context),
        ),
      ),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (badgeCount > 0) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
              decoration: BoxDecoration(
                color: PosTheme.accentViolet,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                badgeCount > 99 ? '99+' : '$badgeCount',
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 10.5,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            const SizedBox(width: 4),
          ],
          Icon(
            Icons.chevron_right_rounded,
            size: 20,
            color: PosTheme.mutedInkOf(context),
          ),
        ],
      ),
      onTap: onTap,
    );
  }
}
