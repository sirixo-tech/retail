import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/formatters.dart';
import '../core/models.dart';
import '../core/push_notification_service.dart';
import '../core/theme.dart';
import '../features/buy_again/buy_again_tab_screen.dart';
import '../features/categories/categories_tab_screen.dart';
import '../features/home/home_hub_screen.dart';
import '../features/orders/live_tracking_screen.dart';
import '../features/orders/orders_hub_screen.dart';
import '../features/profile/profile_screen.dart';
import '../features/search/global_search_screen.dart';
import '../state/app_state.dart';
import '../widgets/taza_animations.dart';
import '../widgets/taza_floating_cart_bar.dart';
import '../widgets/taza_glass.dart';

/// Main Taza 5-Tab Application Shell (`Home | Categories | Buy Again | Orders | Account`):
/// - Crisp white 5-tab bottom nav bar (`1px #EAE3D8` top border, soft peach active pill,
///   subtle burnt-orange live dot on `Orders` when an active order exists)
/// - Stacked spring-animated Floating Live Active Order Pill (when an active order exists)
/// - Stacked spring-animated Floating Burnt-Orange Cart Summary Pill (receives FlyToCart drops!)
/// - STRICTLY ZERO QR Code Scanner anywhere!
class MainShell extends StatefulWidget {
  const MainShell({super.key});

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  @override
  void initState() {
    super.initState();
    PushNotificationService.instance.setOnNotificationTap(
      _handlePushNotificationTap,
    );
  }

  @override
  void dispose() {
    PushNotificationService.instance.setOnNotificationTap(null);
    super.dispose();
  }

  void _handlePushNotificationTap(PushNotificationPayload payload) {
    if (!mounted) return;
    if (payload.hasOrderTrackingTarget) {
      Navigator.of(context).push(
        TazaPageRoute<void>(
          builder: (_) => LiveTrackingScreen(
            orderNumber: payload.orderNumber!,
            trackingToken: payload.trackingToken,
          ),
        ),
      );
      return;
    }
    final state = AppStateScope.maybeOf(context);
    if (state == null) return;
    if (payload.isOrderRelated) {
      state.setTabIndex(3); // Orders Hub
    } else {
      state.setTabIndex(0); // Home / Offers
    }
  }

  void _openSearchWithQuery(String? query) {
    Navigator.of(context).push(
      TazaPageRoute<void>(
        builder: (_) => GlobalSearchScreen(initialQuery: query),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final isGlass = context.isLiquidGlass;
    final currentIndex = state.currentTabIndex.clamp(0, 4);
    final activeOrder = state.activeOrder;
    final hasCart = state.cartItemCount > 0;
    final showActiveOrderPill = activeOrder != null && currentIndex != 3;
    final bottomInset = MediaQuery.of(context).padding.bottom;
    final floatingPillsBottom = isGlass ? (bottomInset + 84.0) : 10.0;

    return Scaffold(
      backgroundColor: taza.canvas,
      extendBody: isGlass,
      body: Stack(
        children: [
          IndexedStack(
            index: currentIndex,
            children: [
              HomeHubScreen(
                onOpenSearchWithQuery: _openSearchWithQuery,
                onOpenCategories: () => state.setTabIndex(1),
              ),
              CategoriesTabScreen(
                onOpenSearchWithQuery: _openSearchWithQuery,
              ),
              const BuyAgainTabScreen(),
              const OrdersHubScreen(isEmbedded: true),
              const ProfileScreen(),
            ],
          ),

          // Stacked Floating Pills above bottom navigation bar
          Positioned(
            left: 14,
            right: 14,
            bottom: floatingPillsBottom,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // 1. Floating Live Active Order Pill
                AnimatedSwitcher(
                  duration: const Duration(milliseconds: 280),
                  switchInCurve: Curves.easeOutBack,
                  transitionBuilder: (child, anim) => SlideTransition(
                    position: Tween<Offset>(
                      begin: const Offset(0, 0.3),
                      end: Offset.zero,
                    ).animate(anim),
                    child: FadeTransition(opacity: anim, child: child),
                  ),
                  child: showActiveOrderPill
                      ? Padding(
                          key: ValueKey('active_order_pill_${activeOrder.id}'),
                          padding: EdgeInsets.only(bottom: hasCart ? 8 : 2),
                          child: _FloatingActiveOrderPill(order: activeOrder),
                        )
                      : const SizedBox.shrink(),
                ),

                // 2. Unified Floating Emerald `View cart` Pill (FlyToCart target!)
                const TazaFloatingCartBar(
                  isFlyTarget: true,
                  wrapperKey: Key('floating_cart_pill_wrapper'),
                ),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: _TazaBottomNavBar(
        currentIndex: currentIndex,
        hasActiveOrder: activeOrder != null,
        onTap: (idx) {
          HapticFeedback.selectionClick();
          state.setTabIndex(idx);
        },
      ),
    );
  }
}

class _FloatingActiveOrderPill extends StatelessWidget {
  const _FloatingActiveOrderPill({required this.order});

  final OrderSummary order;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final label = formatArrivalLabel(
      order.estimatedDeliveryLabel,
      fallback: '${order.statusLabel} · #${order.number}',
    );
    return Center(
      child: TazaGlassSurface(
        borderRadius: BorderRadius.circular(99),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: taza.isDark ? 0.34 : 0.1),
            blurRadius: 16,
            offset: const Offset(0, 4),
          ),
        ],
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            key: const Key('floating_active_order_pill'),
            onTap: () => Navigator.of(context).push(
              TazaPageRoute<void>(
                builder: (_) => LiveTrackingScreen(
                  orderNumber: order.number,
                  trackingToken: order.trackingToken,
                  initialSummary: order,
                ),
              ),
            ),
            borderRadius: BorderRadius.circular(99),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.two_wheeler_rounded,
                    color: taza.brand,
                    size: 18,
                  ),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TazaType.eta(
                        size: 12.5,
                        color: taza.ink,
                        weight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(width: 4),
                  Icon(
                    Icons.chevron_right_rounded,
                    size: 18,
                    color: taza.inkMuted,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TazaBottomNavBar extends StatelessWidget {
  const _TazaBottomNavBar({
    required this.currentIndex,
    required this.hasActiveOrder,
    required this.onTap,
  });

  final int currentIndex;
  final bool hasActiveOrder;
  final ValueChanged<int> onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final isGlass = context.isLiquidGlass;
    const tabs = [
      (Key('nav_tab_home'), Icons.home_outlined, Icons.home_rounded, 'Home'),
      (Key('nav_tab_categories'), Icons.grid_view_outlined, Icons.grid_view_rounded, 'Categories'),
      (Key('nav_tab_buy_again'), Icons.replay_rounded, Icons.replay_rounded, 'Buy Again'),
      (Key('nav_tab_orders'), Icons.receipt_long_outlined, Icons.receipt_long_rounded, 'Orders'),
      (Key('nav_tab_account'), Icons.person_outline_rounded, Icons.person_rounded, 'Account'),
    ];

    final navRow = SizedBox(
      height: isGlass ? 62 : 64,
      child: Row(
        children: List.generate(tabs.length, (i) {
          final (key, icon, activeIcon, label) = tabs[i];
          final selected = currentIndex == i;
          final activeColor = taza.brand;
          final showLiveDot = i == 3 && hasActiveOrder;
          return Expanded(
            child: InkWell(
              key: key,
              borderRadius: BorderRadius.circular(99),
              onTap: () => onTap(i),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 2),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 200),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 11,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: selected
                            ? (isGlass
                                ? taza.brand.withValues(alpha: 0.14)
                                : taza.peachSoft)
                            : Colors.transparent,
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Stack(
                        clipBehavior: Clip.none,
                        children: [
                          Icon(
                            selected ? activeIcon : icon,
                            size: 21,
                            color: selected ? activeColor : taza.inkMuted,
                          ),
                          if (showLiveDot)
                            Positioned(
                              right: -3,
                              top: -2,
                              child: TazaLivePulseBeacon(
                                key: const Key('orders_tab_live_dot'),
                                color: taza.brand,
                                borderColor: selected
                                    ? taza.peachSoft
                                    : taza.surface,
                                size: 7,
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 3),
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        label,
                        maxLines: 1,
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 10.5,
                          fontWeight:
                              selected ? FontWeight.w800 : FontWeight.w500,
                          color: selected ? activeColor : taza.inkMuted,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        }),
      ),
    );

    if (isGlass) {
      return SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
          child: TazaGlassSurface(
            key: const Key('taza_bottom_nav_bar'),
            borderRadius: BorderRadius.circular(99),
            padding: const EdgeInsets.symmetric(horizontal: 6),
            child: Material(
              color: Colors.transparent,
              child: navRow,
            ),
          ),
        ),
      );
    }

    return Container(
      key: const Key('taza_bottom_nav_bar'),
      decoration: BoxDecoration(
        color: taza.surface,
        border: Border(top: BorderSide(color: taza.border, width: 1)),
      ),
      child: SafeArea(
        top: false,
        child: navRow,
      ),
    );
  }
}
