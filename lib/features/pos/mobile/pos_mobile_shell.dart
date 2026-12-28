import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/theme.dart';
import '../../../services/hardware_registry.dart';
import '../../../widgets/shop_open_status_pill.dart';
import '../../orders/orders_sheet.dart';
import '../state/pos_workspace_controller.dart';
import 'pos_mobile_billing_tab.dart';
import 'pos_mobile_cart_view.dart';
import 'pos_mobile_more_tab.dart';

/// Dedicated `< 600 dp` POS Mobile Shell (`F-44`):
///  - Compact single-row mobile top bar (Store Name + compact ShopOpenStatusPill +
///    live Sync/Offline badge + Quick Overflow trigger — zero overflow at 360 dp!)
///  - Persistent slim Offline / Pending Queue strip whenever offline or queue non-empty
///  - `IndexedStack` across 4 tabs (`Sell` | `Cart (N)` | `Orders` | `More`)
///  - Sticky Bottom Cart Pill above the 4-destination `NavigationBar` on `Sell`
///  - Fully `SafeArea` & keyboard (`MediaQuery.viewInsetsOf(context)`) aware
class PosMobileShell extends StatelessWidget {
  final PosWorkspaceController controller;
  final PosWorkspaceActions actions;

  const PosMobileShell({
    super.key,
    required this.controller,
    required this.actions,
  });

  @override
  Widget build(BuildContext context) {
    final keyboardOpen = MediaQuery.viewInsetsOf(context).bottom > 0;
    final activeTab = controller.mobileTabIndex;
    final cartCount = controller.cartBadgeCount;
    final ordersBadge =
        controller.activeOrdersCount + controller.heldCarts.length;
    final showStickyCartPill =
        activeTab == 0 && controller.cart.isNotEmpty && !keyboardOpen;

    return Scaffold(
      key: const Key('pos-mobile-shell'),
      backgroundColor: PosTheme.canvasOf(context),
      resizeToAvoidBottomInset: true,
      body: Column(
        children: [
          _buildTopBar(context),
          if (!controller.isOnline || controller.offlineQueue.isNotEmpty)
            _buildOfflineStrip(context),
          Expanded(
            child: Stack(
              children: [
                IndexedStack(
                  index: activeTab,
                  children: [
                    PosMobileBillingTab(
                      controller: controller,
                      actions: actions,
                    ),
                    PosMobileCartView(
                      controller: controller,
                      actions: actions,
                    ),
                    OrdersAndSalesSheet(
                      key: const Key('mobile-orders-tab'),
                      api: controller.api,
                      session: controller.session,
                      printerConfig: controller.printerConfig,
                      store: controller.store,
                      heldCarts: controller.heldCarts,
                      offlineQueue: controller.offlineQueue,
                      embeddedInMobileShell: true,
                      onResumeHeldCart: (held) {
                        actions.onResumeHeldCart(held);
                        controller.setMobileTab(1);
                      },
                      onDeleteHeldCart: (id) => actions.onDeleteHeldCart(id),
                      onRetryOfflineSync: () =>
                          actions.onFlushOfflineQueue(silent: false),
                      onOrdersMutated: () => controller.pollSyncPulse(),
                    ),
                    PosMobileMoreTab(
                      controller: controller,
                      actions: actions,
                    ),
                  ],
                ),

                // Sticky Bottom Cart Pill docked directly above the NavigationBar
                if (showStickyCartPill)
                  Positioned(
                    left: 12,
                    right: 12,
                    bottom: 8,
                    child: _buildStickyCartPill(context),
                  ),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: keyboardOpen
          ? null
          : _buildBottomNav(
              context,
              activeTab: activeTab,
              cartCount: cartCount,
              ordersBadge: ordersBadge,
            ),
    );
  }

  Widget _buildTopBar(BuildContext context) {
    final dark = PosTheme.isDark(context);

    return Material(
      color: PosTheme.surfaceOf(context),
      child: SafeArea(
        bottom: false,
        child: Container(
          height: 56,
          padding: const EdgeInsets.only(left: 10, right: 4),
          decoration: BoxDecoration(
            border: Border(
              bottom: BorderSide(color: PosTheme.borderOf(context)),
            ),
          ),
          child: Row(
            children: [
              // Compact Brand Badge
              Container(
                width: 30,
                height: 30,
                decoration: BoxDecoration(
                  gradient: PosTheme.brandGradient,
                  borderRadius: BorderRadius.circular(9),
                ),
                child: const Center(
                  child: Text(
                    'S',
                    style: TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w900,
                      fontSize: 15,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),

              // Store Name (flex-safe, ellipsis on narrow phones)
              Expanded(
                child: Text(
                  controller.storeDisplayName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.2,
                    color: PosTheme.inkOf(context),
                  ),
                ),
              ),
              const SizedBox(width: 6),

              // Compact Shop Open/Closed Status Pill
              ShopOpenStatusPill(
                isOpen: controller.shopOpen,
                loading: controller.loadingShopAvailability,
                canToggle:
                    ShopOpenStatusPill.canToggleFor(controller.session.user),
                compact: true,
                height: 32,
                storeName: controller.storeDisplayName,
                onToggle: actions.onToggleShopOpen,
              ),

              // Live Sync / Offline Status Button (48x48 tap area)
              ListenableBuilder(
                listenable: PosHardwareTelemetry.instance,
                builder: (ctx, _) {
                  final pendingTotal = controller.offlineQueue.length +
                      PosHardwareTelemetry.instance.pendingPrintJobsCount;
                  final accent = !controller.isOnline
                      ? PosTheme.rose
                      : (pendingTotal > 0 ? PosTheme.amber : PosTheme.emerald);

                  return Tooltip(
                    message: controller.isOnline
                        ? (pendingTotal > 0
                            ? 'Sync ($pendingTotal queued)'
                            : 'Online · Synced')
                        : 'Offline · ${controller.offlineQueue.length} queued',
                    child: InkWell(
                      key: const Key('mobile-top-sync-btn'),
                      onTap: actions.onOpenSyncCenter,
                      borderRadius: BorderRadius.circular(999),
                      child: SizedBox(
                        width: 44,
                        height: 48,
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            controller.syncing
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  )
                                : Icon(
                                    !controller.isOnline
                                        ? Icons.cloud_off_rounded
                                        : (pendingTotal > 0
                                            ? Icons.cloud_upload_outlined
                                            : Icons.cloud_done_outlined),
                                    size: 21,
                                    color: accent,
                                  ),
                            if (pendingTotal > 0)
                              Positioned(
                                top: 7,
                                right: 5,
                                child: Container(
                                  constraints: const BoxConstraints(
                                    minWidth: 16,
                                    minHeight: 16,
                                  ),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 4,
                                  ),
                                  decoration: BoxDecoration(
                                    color: accent,
                                    borderRadius: BorderRadius.circular(999),
                                    border: Border.all(
                                      color: PosTheme.surfaceOf(ctx),
                                      width: 1.5,
                                    ),
                                  ),
                                  child: Center(
                                    child: Text(
                                      pendingTotal > 99 ? '99+' : '$pendingTotal',
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 9,
                                        fontWeight: FontWeight.w900,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),

              // Quick Overflow Trigger (Notifications, Store Display, Shift, Lock, More)
              PopupMenuButton<String>(
                key: const Key('mobile-top-overflow-btn'),
                tooltip: 'Quick actions',
                color: PosTheme.surfaceOf(context),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                  side: BorderSide(color: PosTheme.borderOf(context)),
                ),
                onSelected: (value) {
                  switch (value) {
                    case 'shift':
                      actions.onOpenShiftModal();
                    case 'orders':
                      controller.setMobileTab(2);
                    case 'display':
                      actions.onOpenStoreDisplay();
                    case 'notifications':
                      actions.onOpenNotifications();
                    case 'lock':
                      actions.onLockRegister();
                    case 'more':
                      controller.setMobileTab(3);
                  }
                },
                itemBuilder: (_) => [
                  PopupMenuItem(
                    value: 'shift',
                    child: Row(
                      children: [
                        Icon(
                          Icons.point_of_sale_rounded,
                          size: 18,
                          color: controller.activeShift != null
                              ? PosTheme.emerald
                              : PosTheme.accentViolet,
                        ),
                        const SizedBox(width: 10),
                        Text(
                          controller.activeShift != null
                              ? 'Shift Summary / Close'
                              : 'Open Register Shift',
                        ),
                      ],
                    ),
                  ),
                  const PopupMenuItem(
                    value: 'orders',
                    child: Row(
                      children: [
                        Icon(Icons.receipt_long_outlined, size: 18),
                        SizedBox(width: 10),
                        Text('Orders & Held Bills'),
                      ],
                    ),
                  ),
                  if (controller.session.isFeatureEnabled('orders.store_display'))
                    const PopupMenuItem(
                      value: 'display',
                      child: Row(
                        children: [
                          Icon(Icons.tv_rounded, size: 18),
                          SizedBox(width: 10),
                          Text('Store Display Board'),
                        ],
                      ),
                    ),
                  PopupMenuItem(
                    value: 'notifications',
                    child: Row(
                      children: [
                        const Icon(Icons.notifications_none_rounded, size: 18),
                        const SizedBox(width: 10),
                        Text(
                          controller.unreadNotificationsCount > 0
                              ? 'Notifications (${controller.unreadNotificationsCount})'
                              : 'Notifications',
                        ),
                      ],
                    ),
                  ),
                  const PopupMenuItem(
                    value: 'lock',
                    child: Row(
                      children: [
                        Icon(Icons.lock_outline_rounded, size: 18),
                        SizedBox(width: 10),
                        Text('Lock Register'),
                      ],
                    ),
                  ),
                  const PopupMenuItem(
                    value: 'more',
                    child: Row(
                      children: [
                        Icon(Icons.grid_view_rounded, size: 18),
                        SizedBox(width: 10),
                        Text('More Tools & Settings'),
                      ],
                    ),
                  ),
                ],
                child: SizedBox(
                  width: 44,
                  height: 48,
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      Icon(
                        Icons.more_vert_rounded,
                        size: 22,
                        color: dark ? PosTheme.inkDark : PosTheme.inkLight,
                      ),
                      if (controller.unreadNotificationsCount > 0)
                        Positioned(
                          top: 10,
                          right: 9,
                          child: Container(
                            width: 8,
                            height: 8,
                            decoration: const BoxDecoration(
                              shape: BoxShape.circle,
                              color: PosTheme.accentViolet,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildOfflineStrip(BuildContext context) {
    final dark = PosTheme.isDark(context);
    final offline = !controller.isOnline;
    final queued = controller.offlineQueue.length;
    final color = offline ? PosTheme.rose : PosTheme.amber;

    return Material(
      color: dark
          ? color.withValues(alpha: 0.16)
          : (offline ? PosTheme.roseBg : PosTheme.amberBg),
      child: InkWell(
        onTap: actions.onOpenSyncCenter,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
          decoration: BoxDecoration(
            border: Border(
              bottom: BorderSide(
                color: offline ? PosTheme.roseBorder : PosTheme.amberBorder,
              ),
            ),
          ),
          child: Row(
            children: [
              Icon(
                offline ? Icons.wifi_off_rounded : Icons.cloud_upload_outlined,
                size: 15,
                color: color,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  offline
                      ? 'Offline mode · $queued bill(s) queued'
                      : '$queued offline bill(s) awaiting sync',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    color: color,
                  ),
                ),
              ),
              Text(
                'Sync →',
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w800,
                  color: color,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildStickyCartPill(BuildContext context) {
    final totals = controller.totals;
    final itemCount = controller.cartBadgeCount;

    return Material(
      color: Colors.transparent,
      child: Container(
        key: const Key('mobile-sticky-cart-pill'),
        constraints: const BoxConstraints(minHeight: 56),
        decoration: BoxDecoration(
          gradient: PosTheme.payGradient,
          borderRadius: BorderRadius.circular(16),
          boxShadow: [
            BoxShadow(
              color: PosTheme.accentViolet.withValues(alpha: 0.36),
              blurRadius: 18,
              offset: const Offset(0, 6),
            ),
          ],
        ),
        child: Row(
          children: [
            Expanded(
              child: InkWell(
                key: const Key('mobile-sticky-cart-open-btn'),
                onTap: () => controller.setMobileTab(1),
                borderRadius: const BorderRadius.horizontal(
                  left: Radius.circular(16),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 10,
                  ),
                  child: Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 4,
                        ),
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.2),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.shopping_cart_rounded,
                              size: 16,
                              color: Colors.white,
                            ),
                            const SizedBox(width: 4),
                            Text(
                              '$itemCount',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 12.5,
                                fontWeight: FontWeight.w900,
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              PosFormat.inr(totals.grandTotalPaise),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 15.5,
                                fontWeight: FontWeight.w900,
                                fontFeatures: [FontFeature.tabularFigures()],
                              ),
                            ),
                            Text(
                              'Tap to review cart',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: 0.85),
                                fontSize: 10.5,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: InkWell(
                key: const Key('mobile-quick-charge-btn'),
                onTap: actions.onCheckout,
                borderRadius: BorderRadius.circular(12),
                child: Container(
                  constraints: const BoxConstraints(minHeight: 42),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        'Charge',
                        style: TextStyle(
                          color: PosTheme.heroPurpleDeep,
                          fontSize: 13,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      SizedBox(width: 4),
                      Icon(
                        Icons.arrow_forward_rounded,
                        size: 16,
                        color: PosTheme.heroPurpleDeep,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildBottomNav(
    BuildContext context, {
    required int activeTab,
    required int cartCount,
    required int ordersBadge,
  }) {
    final dark = PosTheme.isDark(context);

    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: PosTheme.borderOf(context))),
      ),
      child: NavigationBar(
        key: const Key('pos-mobile-nav-bar'),
        selectedIndex: activeTab,
        onDestinationSelected: controller.setMobileTab,
        height: 66,
        backgroundColor: PosTheme.surfaceOf(context),
        surfaceTintColor: Colors.transparent,
        indicatorColor: dark
            ? PosTheme.accentViolet.withValues(alpha: 0.25)
            : PosTheme.accentSoft,
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        destinations: [
          const NavigationDestination(
            key: Key('mobile-nav-sell'),
            icon: Icon(Icons.storefront_outlined),
            selectedIcon: Icon(
              Icons.storefront_rounded,
              color: PosTheme.accentViolet,
            ),
            label: 'Sell',
          ),
          NavigationDestination(
            key: const Key('mobile-nav-cart'),
            icon: Badge.count(
              count: cartCount,
              isLabelVisible: cartCount > 0,
              backgroundColor: PosTheme.accentViolet,
              child: const Icon(Icons.shopping_cart_outlined),
            ),
            selectedIcon: Badge.count(
              count: cartCount,
              isLabelVisible: cartCount > 0,
              backgroundColor: PosTheme.accentViolet,
              child: const Icon(
                Icons.shopping_cart_rounded,
                color: PosTheme.accentViolet,
              ),
            ),
            label: cartCount > 0 ? 'Cart ($cartCount)' : 'Cart',
          ),
          NavigationDestination(
            key: const Key('mobile-nav-orders'),
            icon: Badge.count(
              count: ordersBadge,
              isLabelVisible: ordersBadge > 0,
              backgroundColor: PosTheme.amber,
              child: const Icon(Icons.receipt_long_outlined),
            ),
            selectedIcon: Badge.count(
              count: ordersBadge,
              isLabelVisible: ordersBadge > 0,
              backgroundColor: PosTheme.amber,
              child: const Icon(
                Icons.receipt_long_rounded,
                color: PosTheme.accentViolet,
              ),
            ),
            label: 'Orders',
          ),
          NavigationDestination(
            key: const Key('mobile-nav-more'),
            icon: Badge(
              isLabelVisible: controller.unreadNotificationsCount > 0 ||
                  controller.activeShift == null,
              backgroundColor: controller.activeShift == null
                  ? PosTheme.amber
                  : PosTheme.accentViolet,
              child: const Icon(Icons.grid_view_outlined),
            ),
            selectedIcon: Badge(
              isLabelVisible: controller.unreadNotificationsCount > 0 ||
                  controller.activeShift == null,
              backgroundColor: controller.activeShift == null
                  ? PosTheme.amber
                  : PosTheme.accentViolet,
              child: const Icon(
                Icons.grid_view_rounded,
                color: PosTheme.accentViolet,
              ),
            ),
            label: 'More',
          ),
        ],
      ),
    );
  }
}
