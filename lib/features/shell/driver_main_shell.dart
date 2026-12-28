import 'package:flutter/material.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';
import '../../widgets/driver_badges.dart';
import '../account/driver_account_screen.dart';
import '../dispatch/dispatch_map_screen.dart';
import '../earnings/earnings_cod_screen.dart';
import '../fleet/fleet_trip_runner_screen.dart';
import '../orders/order_execution_screen.dart';
import '../orders/orders_queue_screen.dart';

/// Main Authenticated Delivery Partner Shell.
/// Features persistent top Duty Header (Driver monogram, Store name, GPS/Offline badge,
/// tactile animated ONLINE/OFFLINE pill), 4 bottom tabs (`Dispatch | Orders | Earnings | Account`),
/// and automatic full-screen 30s Incoming Offer Overlay.
class DriverMainShell extends StatefulWidget {
  const DriverMainShell({
    super.key,
    required this.state,
    this.imagePickerHook,
  });

  final DriverState state;
  final PodImagePickerHook? imagePickerHook;

  @override
  State<DriverMainShell> createState() => _DriverMainShellState();
}

class _DriverMainShellState extends State<DriverMainShell> {
  int _tabIndex = 0;
  OrdersQueueFilter? _requestedOrdersFilter;
  int _ordersFilterVersion = 0;

  @override
  void initState() {
    super.initState();
    widget.state.addListener(_handleStateChanged);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _consumePendingPushNavigation();
    });
  }

  @override
  void didUpdateWidget(covariant DriverMainShell oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state != widget.state) {
      oldWidget.state.removeListener(_handleStateChanged);
      widget.state.addListener(_handleStateChanged);
    }
  }

  @override
  void dispose() {
    widget.state.removeListener(_handleStateChanged);
    super.dispose();
  }

  void _handleStateChanged() {
    _consumePendingPushNavigation();
  }

  void _consumePendingPushNavigation() {
    if (!mounted) return;
    if (widget.state.consumePendingRevealOfferOverlay()) {
      Navigator.of(context).popUntil((route) => route.isFirst);
      return;
    }
    final targetTripId = widget.state.consumePendingNavigationTripId();
    if (targetTripId != null && targetTripId.isNotEmpty) {
      setState(() {
        _tabIndex = 1;
        _requestedOrdersFilter = OrdersQueueFilter.fleetTrips;
        _ordersFilterVersion += 1;
      });
      Navigator.of(context).popUntil((route) => route.isFirst);
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => FleetTripRunnerScreen(
            state: widget.state,
            tripId: targetTripId,
            imagePickerHook: widget.imagePickerHook,
          ),
        ),
      );
      return;
    }
    final targetOrderId = widget.state.consumePendingNavigationOrderId();
    if (targetOrderId == null || targetOrderId.isEmpty) return;

    setState(() => _tabIndex = 1);
    Navigator.of(context).popUntil((route) => route.isFirst);
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => OrderExecutionScreen(
          state: widget.state,
          orderId: targetOrderId,
          imagePickerHook: widget.imagePickerHook,
        ),
      ),
    );
  }

  void _selectTab(int idx, {OrdersQueueFilter? ordersFilter}) {
    setState(() {
      _tabIndex = idx;
      if (ordersFilter != null) {
        _requestedOrdersFilter = ordersFilter;
        _ordersFilterVersion += 1;
      }
    });
    if (idx == 1) {
      widget.state.loadFleetTrips(silent: true);
    } else if (idx == 2) {
      widget.state.loadLedger(silent: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final state = widget.state;

    return AnimatedBuilder(
      animation: state,
      builder: (context, _) {
        final driver = state.driver;

        return Scaffold(
          backgroundColor: p.canvas,
          appBar: PreferredSize(
            preferredSize: const Size.fromHeight(96),
            child: Container(
              decoration: BoxDecoration(
                color: p.surface,
                border: Border(bottom: BorderSide(color: p.border)),
              ),
              child: SafeArea(
                bottom: false,
                child: Padding(
                  padding:
                      const EdgeInsets.fromLTRB(16, 8, 16, 8),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Row(
                        children: [
                          // Driver Monogram Avatar (theme-aware container)
                          Container(
                            width: 40,
                            height: 40,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: p.isDark
                                  ? p.brandSoft
                                  : DriverColors.inkLight,
                              borderRadius: BorderRadius.circular(12),
                              border: p.isDark
                                  ? Border.all(
                                      color: DriverColors.brand
                                          .withValues(alpha: 0.45),
                                    )
                                  : null,
                            ),
                            child: Text(
                              DriverType.initials(driver?.name ?? 'DP'),
                              style: TextStyle(
                                fontFamily: DriverType.fontFamily,
                                fontSize: 13.5,
                                fontWeight: FontWeight.w800,
                                color: p.isDark
                                    ? DriverColors.brandGlow
                                    : Colors.white,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          // Driver & Store Name
                          Expanded(
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  driver?.name ?? 'Delivery Partner',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.titleMedium,
                                ),
                                Row(
                                  children: [
                                    Flexible(
                                      child: Text(
                                        driver?.storeName ?? 'SelfX Store',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(context).textTheme.bodySmall,
                                      ),
                                    ),
                                    if (state.queuedActionsCount > 0) ...[
                                      const SizedBox(width: 6),
                                      InkWell(
                                        key: const Key('header_offline_queue_badge'),
                                        onTap: () => state.flushOfflineQueue(),
                                        borderRadius: BorderRadius.circular(99),
                                        child: Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 6,
                                            vertical: 2,
                                          ),
                                          decoration: BoxDecoration(
                                            color: p.amberBg,
                                            borderRadius: BorderRadius.circular(99),
                                            border: Border.all(
                                              color: DriverColors.amberBorder,
                                            ),
                                          ),
                                          child: Text(
                                            '${state.queuedActionsCount} queued',
                                            style: DriverType.tabular(
                                              fontSize: 10,
                                              fontWeight: FontWeight.w800,
                                              color: p.amberInk,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),

                          // Tactile Animated ONLINE / OFFLINE Pill Switch
                          InkWell(
                            key: const Key('duty_toggle_pill'),
                            onTap: state.isTogglingDuty
                                ? null
                                : () => state.toggleDutyOnline(!state.isOnline),
                            borderRadius: BorderRadius.circular(999),
                            child: AnimatedContainer(
                              duration: const Duration(milliseconds: 220),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                                vertical: 8,
                              ),
                              decoration: BoxDecoration(
                                color: state.isOnline ? p.mintBg : p.surfaceSoft,
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(
                                  color: state.isOnline
                                      ? DriverColors.mintBorder
                                      : p.border,
                                  width: 1.4,
                                ),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  if (state.isTogglingDuty)
                                    SizedBox(
                                      width: 12,
                                      height: 12,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        color: state.isOnline
                                            ? p.mintInk
                                            : p.muted,
                                      ),
                                    )
                                  else
                                    Container(
                                      width: 9,
                                      height: 9,
                                      decoration: BoxDecoration(
                                        shape: BoxShape.circle,
                                        color: state.isOnline
                                            ? DriverColors.mintBorder
                                            : p.subtle,
                                      ),
                                    ),
                                  const SizedBox(width: 7),
                                  Text(
                                    state.isOnline ? 'ONLINE' : 'OFFLINE',
                                    key: const Key('duty_status_text'),
                                    style: TextStyle(
                                      fontFamily: DriverType.fontFamily,
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                      letterSpacing: 0.5,
                                      color: state.isOnline ? p.mintInk : p.muted,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          Flexible(
                            child: GpsSourceStatusChip(
                              key: const Key('header_gps_source_chip'),
                              gpsSource: state.gpsSource,
                              hardwareDeviceActive: state.hardwareDeviceActive,
                              hardwareLastPingAt: state.hardwareLastPingAt,
                              compact: true,
                            ),
                          ),
                          if (state.isHardwareGpsPrimary) ...[
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'Phone GPS on standby',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontFamily: DriverType.fontFamily,
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w600,
                                  color: p.muted,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          body: IndexedStack(
            index: _tabIndex,
            children: [
              DispatchMapScreen(
                state: state,
                onJumpToOrdersTab: ({OrdersQueueFilter? initialFilter}) =>
                    _selectTab(1, ordersFilter: initialFilter),
                imagePickerHook: widget.imagePickerHook,
              ),
              OrdersQueueScreen(
                state: state,
                initialFilter: _requestedOrdersFilter,
                filterRequestVersion: _ordersFilterVersion,
                imagePickerHook: widget.imagePickerHook,
              ),
              EarningsCodScreen(state: state),
              DriverAccountScreen(state: state),
            ],
          ),
          bottomNavigationBar: Container(
            decoration: BoxDecoration(
              color: p.surface,
              border: Border(top: BorderSide(color: p.border)),
            ),
            child: SafeArea(
              top: false,
              child: Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                child: Row(
                  children: [
                    _BottomNavItem(
                      key: const Key('nav_tab_dispatch'),
                      icon: Icons.map_outlined,
                      activeIcon: Icons.map_rounded,
                      label: 'Dispatch',
                      selected: _tabIndex == 0,
                      onTap: () => _selectTab(0),
                    ),
                    _BottomNavItem(
                      key: const Key('nav_tab_orders'),
                      icon: Icons.inventory_2_outlined,
                      activeIcon: Icons.inventory_2_rounded,
                      label: 'Orders',
                      badgeCount: state.totalOrdersBadgeCount,
                      selected: _tabIndex == 1,
                      onTap: () => _selectTab(1),
                    ),
                    _BottomNavItem(
                      key: const Key('nav_tab_earnings'),
                      icon: Icons.account_balance_wallet_outlined,
                      activeIcon: Icons.account_balance_wallet_rounded,
                      label: 'Earnings',
                      selected: _tabIndex == 2,
                      onTap: () => _selectTab(2),
                    ),
                    _BottomNavItem(
                      key: const Key('nav_tab_account'),
                      icon: Icons.person_outline_rounded,
                      activeIcon: Icons.person_rounded,
                      label: 'Account',
                      selected: _tabIndex == 3,
                      onTap: () => _selectTab(3),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _BottomNavItem extends StatelessWidget {
  const _BottomNavItem({
    super.key,
    required this.icon,
    required this.activeIcon,
    required this.label,
    required this.selected,
    required this.onTap,
    this.badgeCount = 0,
  });

  final IconData icon;
  final IconData activeIcon;
  final String label;
  final bool selected;
  final VoidCallback onTap;
  final int badgeCount;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Expanded(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          padding: const EdgeInsets.symmetric(vertical: 8),
          decoration: BoxDecoration(
            color: selected ? p.brandSoft : Colors.transparent,
            borderRadius: BorderRadius.circular(14),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Stack(
                clipBehavior: Clip.none,
                children: [
                  Icon(
                    selected ? activeIcon : icon,
                    size: 22,
                    color: selected ? DriverColors.brand : p.muted,
                  ),
                  if (badgeCount > 0)
                    Positioned(
                      right: -10,
                      top: -5,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 5,
                          vertical: 1,
                        ),
                        decoration: BoxDecoration(
                          color: DriverColors.brand,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          badgeCount > 99 ? '99+' : '$badgeCount',
                          style: DriverType.tabular(
                            fontSize: 9.5,
                            fontWeight: FontWeight.w800,
                            color: Colors.white,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 3),
              Text(
                label,
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 11.5,
                  fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                  color: selected ? DriverColors.brand : p.muted,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
