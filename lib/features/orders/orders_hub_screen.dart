import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_animations.dart';
import '../../widgets/taza_error_view.dart';
import '../auth/auth_screen.dart';
import '../cart/cart_checkout_screen.dart';
import '../profile/profile_screen.dart';
import 'delivered_order_detail_screen.dart';
import 'live_tracking_screen.dart';

/// Tab 4 / Standalone Screen (Reference Image 12): Taza Your Orders Hub.
/// - Clean white header (`Your Orders`, optional `←` ONLY when pushed standalone,
///   circular warm-stone Search icon toggling inline search input)
/// - Compact `All | Returns` pill strip rendered ONLY when the user has returns
/// - Active order card highlighted with `1.5px #C84B1F` burnt-orange border,
///   soft peach `🛵 ARRIVING IN ...` pill, bold tabular total, up to 3 square
///   `52×52` `#EAE6DF` (`BoxFit.cover`) thumbnails, right-aligned Order # & item
///   summary, full-width burnt-orange `Track Live Order` button
/// - `Past Orders` white cards (`16px` radius, `1px #EAE3D8`) with emerald check
///   `Delivered · 15 Dec, 8:14 PM`, bold tabular price, 3 `52×52` thumbnails,
///   twin side-by-side `View Details` + burnt-orange outlined `↻ Reorder` buttons!
class OrdersHubScreen extends StatefulWidget {
  const OrdersHubScreen({super.key, this.isEmbedded = false});

  final bool isEmbedded;

  @override
  State<OrdersHubScreen> createState() => _OrdersHubScreenState();
}

class _OrdersHubScreenState extends State<OrdersHubScreen> {
  bool _showSearch = false;
  bool _returnsOnly = false;
  final TextEditingController _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final state = AppStateScope.of(context);
      if (state.isSignedIn && state.orders.isEmpty) {
        state.refreshOrders();
      }
    });
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _reorder(OrderSummary order) async {
    final state = AppStateScope.of(context);
    if (order.lines.isEmpty) {
      UserToast.info('No item lines available to reorder.');
      return;
    }
    final store = state.resolveStore(
      slug: order.storeSlug,
      name: order.storeName,
      id: order.storeId,
      logoUrl: order.storeLogoUrl,
    );

    if (state.wouldConflictStore(store.slug)) {
      final ok = await showStoreSwitchDialog(
        context,
        currentStoreName: state.cartStore?.name ?? 'another store',
        newStoreName: store.name,
      );
      if (!ok) return;
      state.clearCart();
    }

    List<ProductItem>? storeCatalog;
    if (state.activeStore?.slug != store.slug ||
        state.activeStoreItems.isEmpty) {
      try {
        final page = await state.api.fetchStoreItemsPage(
          store.slug,
          storeName: store.name,
          perPage: 100,
        );
        storeCatalog = page.items;
      } catch (_) {}
    }

    var addedCount = 0;
    var skippedCount = 0;
    for (final line in order.lines) {
      final resolved = state.resolveLiveProductForReorder(
        line,
        store,
        storeCatalog: storeCatalog,
      );
      if (resolved == null || resolved.isOutOfStock) {
        skippedCount++;
        continue;
      }
      state.addToCart(
        resolved,
        store,
        qty: line.qty.ceil().clamp(1, 99),
        forceSwitch: true,
      );
      addedCount++;
    }
    if (!mounted) return;
    if (addedCount == 0) {
      UserToast.warning(
        'None of the items from this order are currently available in ${store.name}.',
      );
      return;
    }
    if (skippedCount > 0) {
      UserToast.info(
        'Added $addedCount ${addedCount == 1 ? 'item' : 'items'} ($skippedCount unavailable)',
      );
    } else {
      UserToast.success(
        'Added $addedCount ${addedCount == 1 ? 'item' : 'items'} to your cart',
      );
    }
    Navigator.of(context).push(
      TazaPageRoute<void>(
        builder: (_) => const CartCheckoutScreen(isStandalone: true),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final query = _searchCtrl.text.trim().toLowerCase();
    final hasAnyReturns = state.orders.any((o) => o.hasReturn);
    if (!hasAnyReturns && _returnsOnly) {
      _returnsOnly = false;
    }

    final filtered = state.orders.where((o) {
      if (_returnsOnly && !o.hasReturn) return false;
      if (query.isEmpty) return true;
      return o.number.toLowerCase().contains(query) ||
          o.storeName.toLowerCase().contains(query) ||
          o.lines.any((l) => l.name.toLowerCase().contains(query));
    }).toList();

    final activeOrders = filtered.where((o) => o.isActive).toList();
    final pastOrders = filtered.where((o) => !o.isActive).toList();
    final showBack = !widget.isEmbedded && Navigator.of(context).canPop();

    return Scaffold(
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        automaticallyImplyLeading: false,
        leading: showBack
            ? IconButton(
                key: const Key('orders_back_btn'),
                icon: Icon(Icons.arrow_back_rounded, color: taza.ink),
                onPressed: () => Navigator.of(context).pop(),
              )
            : null,
        title: Text(
          'Your Orders',
          key: const Key('orders_hub_title'),
          style: TazaType.sectionTitle(size: 20, color: taza.ink),
        ),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 14),
            child: InkWell(
              key: const Key('orders_search_toggle_btn'),
              onTap: () => setState(() {
                _showSearch = !_showSearch;
                if (!_showSearch) _searchCtrl.clear();
              }),
              borderRadius: BorderRadius.circular(99),
              child: Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: taza.highlightTile,
                  shape: BoxShape.circle,
                  border: Border.all(color: taza.border),
                ),
                child: Icon(
                  _showSearch ? Icons.close_rounded : Icons.search_rounded,
                  color: taza.ink,
                  size: 19,
                ),
              ),
            ),
          ),
        ],
        bottom: PreferredSize(
          preferredSize: Size.fromHeight(_showSearch ? 58 : 1),
          child: Column(
            children: [
              if (_showSearch)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: TextField(
                    key: const Key('orders_search_input'),
                    controller: _searchCtrl,
                    autofocus: true,
                    onChanged: (_) => setState(() {}),
                    decoration: const InputDecoration(
                      hintText: 'Search by order # or item...',
                      prefixIcon: Icon(Icons.search_rounded, size: 19),
                      isDense: true,
                    ),
                  ),
                ),
              Divider(height: 1, color: taza.border),
            ],
          ),
        ),
      ),
      body: !state.isSignedIn && state.orders.isEmpty
          ? TazaErrorView(
              key: const Key('orders_signed_out_view'),
              kind: TazaErrorKind.empty,
              title: 'Sign in to view your orders',
              message:
                  'Track live deliveries, rate riders, download GST invoices & reorder in 1 tap.',
              retryLabel: 'Sign In',
              onRetry: () => Navigator.of(context).push(
                MaterialPageRoute<void>(
                  builder: (_) => const AuthScreen(allowBack: true),
                ),
              ),
            )
          : state.ordersLoading && state.orders.isEmpty
              ? ListView.separated(
                  key: const Key('orders_loading_skeleton'),
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 36),
                  itemCount: 3,
                  separatorBuilder: (_, _) => const SizedBox(height: 12),
                  itemBuilder: (_, _) => Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: taza.surface,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: taza.border),
                    ),
                    child: const Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            TazaShimmerBox(width: 140, height: 18, borderRadius: 8),
                            Spacer(),
                            TazaShimmerBox(width: 64, height: 18, borderRadius: 8),
                          ],
                        ),
                        SizedBox(height: 14),
                        Row(
                          children: [
                            TazaShimmerBox(width: 52, height: 52, borderRadius: 12),
                            SizedBox(width: 8),
                            TazaShimmerBox(width: 52, height: 52, borderRadius: 12),
                            Spacer(),
                            TazaShimmerBox(width: 110, height: 14, borderRadius: 6),
                          ],
                        ),
                        SizedBox(height: 14),
                        TazaShimmerBox(height: 44, borderRadius: 12),
                      ],
                    ),
                  ),
                )
              : state.ordersError != null && state.orders.isEmpty
              ? TazaErrorView.fromError(
                  state.ordersError!,
                  key: const Key('orders_error_view'),
                  title: 'Unable to load your orders',
                  retryLabel: 'Try Again',
                  onRetry: () => state.refreshOrders(),
                )
              : filtered.isEmpty
                  ? TazaErrorView(
                      key: const Key('orders_empty_view'),
                      kind: query.isNotEmpty
                          ? TazaErrorKind.notFound
                          : TazaErrorKind.empty,
                      title: query.isNotEmpty
                          ? 'No matching orders'
                          : 'No orders yet',
                      message: query.isNotEmpty
                          ? 'Try searching with a different order number or product name.'
                          : 'Your live deliveries and past orders will appear here.',
                    )
              : RefreshIndicator(
                  color: taza.brand,
                  onRefresh: () => state.refreshOrders(),
                  child: ListView(
                    padding: EdgeInsets.fromLTRB(
                      16,
                      16,
                      16,
                      widget.isEmbedded ? 148 : 36,
                    ),
                    children: [
                      // Optional Returns filter strip (ONLY shown if user has return requests)
                      if (hasAnyReturns) ...[
                        Row(
                          children: [
                            _OrderFilterPill(
                              key: const Key('orders_filter_all'),
                              label: 'All (${state.orders.length})',
                              selected: !_returnsOnly,
                              onTap: () => setState(() => _returnsOnly = false),
                            ),
                            const SizedBox(width: 8),
                            _OrderFilterPill(
                              key: const Key('orders_filter_returns'),
                              label:
                                  'Returns (${state.orders.where((o) => o.hasReturn).length})',
                              selected: _returnsOnly,
                              onTap: () => setState(() => _returnsOnly = true),
                            ),
                          ],
                        ),
                        const SizedBox(height: 14),
                      ],

                      // Active Order Cards (1.5px burnt-orange border — Image 12)
                      for (var idx = 0; idx < activeOrders.length; idx++) ...[
                        TazaAnimatedEntrance(
                          delayMs: (idx * 45).clamp(0, 180),
                          child: _ActiveOrderCard(
                            order: activeOrders[idx],
                            onTrack: () => Navigator.of(context).push(
                              TazaPageRoute<void>(
                                builder: (_) => LiveTrackingScreen(
                                  orderNumber: activeOrders[idx].number,
                                  trackingToken:
                                      activeOrders[idx].trackingToken,
                                  initialSummary: activeOrders[idx],
                                ),
                              ),
                            ),
                            onCancelSupport: activeOrders[idx].isPlaced
                                ? () => showStoreSupportSheet(
                                      context,
                                      storeSlug: activeOrders[idx].storeSlug,
                                      initialOrderNumber:
                                          activeOrders[idx].number,
                                      initialSubject:
                                          'Cancel request · Order #${activeOrders[idx].number}',
                                    )
                                : null,
                          ),
                        ),
                        const SizedBox(height: 16),
                      ],

                      // Past Orders Section (Image 12)
                      if (pastOrders.isNotEmpty) ...[
                        Padding(
                          padding: const EdgeInsets.only(top: 4, bottom: 12),
                          child: Text(
                            'Past Orders',
                            style: TazaType.sectionTitle(
                              size: 17.5,
                              color: taza.ink,
                            ),
                          ),
                        ),
                        for (var idx = 0; idx < pastOrders.length; idx++) ...[
                          TazaAnimatedEntrance(
                            delayMs: ((idx + 1) * 40).clamp(0, 180),
                            child: _PastOrderCard(
                              order: pastOrders[idx],
                              onViewDetails: () => Navigator.of(context).push(
                                TazaPageRoute<void>(
                                  builder: (_) => DeliveredOrderDetailScreen(
                                    order: pastOrders[idx],
                                  ),
                                ),
                              ),
                              onReorder: () => _reorder(pastOrders[idx]),
                            ),
                          ),
                          const SizedBox(height: 12),
                        ],
                      ],
                    ],
                  ),
                ),
    );
  }
}

class _OrderFilterPill extends StatelessWidget {
  const _OrderFilterPill({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final activeFg = taza.isDark ? taza.brand : taza.cocoa;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
        decoration: BoxDecoration(
          color: selected ? taza.peachSoft : taza.surface,
          borderRadius: BorderRadius.circular(99),
          border: Border.all(
            color: selected ? taza.brand : taza.border,
            width: selected ? 1.4 : 1,
          ),
        ),
        child: Text(
          label,
          style: TazaType.badge(
            size: 12,
            color: selected ? activeFg : taza.inkMuted,
            weight: selected ? FontWeight.w800 : FontWeight.w600,
          ),
        ),
      ),
    );
  }
}

class _ActiveOrderCard extends StatelessWidget {
  const _ActiveOrderCard({
    required this.order,
    required this.onTrack,
    this.onCancelSupport,
  });

  final OrderSummary order;
  final VoidCallback onTrack;
  final VoidCallback? onCancelSupport;

  String _relativeDayLabel() {
    final iso = order.createdAt;
    if (iso == null || iso.trim().isEmpty) return 'Today';
    final dt = parseServerDateTime(iso);
    if (dt == null) return 'Today';
    final now = DateTime.now();
    if (dt.year == now.year && dt.month == now.month && dt.day == now.day) {
      return 'Today';
    }
    return formatOrderDate(iso);
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final badgeLabel = formatArrivalLabel(
      order.estimatedDeliveryLabel,
      fallback: order.displayStatus,
    ).toUpperCase();

    return TazaPressableScale(
      pressedScale: 0.985,
      child: Container(
        key: Key('active_order_card_${order.id}'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: taza.brand, width: 1.5),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Flexible(
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 5,
                  ),
                  decoration: BoxDecoration(
                    color: taza.peachSoft,
                    borderRadius: BorderRadius.circular(99),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.two_wheeler_rounded,
                        size: 14,
                        color: taza.isDark ? taza.brand : taza.cocoa,
                      ),
                      const SizedBox(width: 5),
                      Flexible(
                        child: Text(
                          badgeLabel,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TazaType.badge(
                            size: 10.5,
                            color: taza.isDark ? taza.brand : taza.cocoa,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Text(
                formatPaise(order.totalPaise),
                style: TazaType.price(size: 16, color: taza.ink),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              _OrderThumbStrip(lines: order.lines),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      'Order #${order.number}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TazaType.price(
                        size: 13.5,
                        color: taza.ink,
                        weight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${order.itemCount} ${order.itemCount == 1 ? 'item' : 'items'} · ${_relativeDayLabel()}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TazaType.eta(
                        size: 12,
                        color: taza.inkMuted,
                        weight: FontWeight.w500,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            height: 46,
            child: FilledButton(
              key: Key('track_live_order_btn_${order.id}'),
              onPressed: onTrack,
              style: FilledButton.styleFrom(
                backgroundColor: taza.brand,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              child: const Text('Track Live Order'),
            ),
          ),
          if (onCancelSupport != null) ...[
            const SizedBox(height: 6),
            Center(
              child: TextButton.icon(
                key: Key('orders_cancel_support_btn_${order.id}'),
                onPressed: onCancelSupport,
                style: TextButton.styleFrom(
                  foregroundColor: taza.inkMuted,
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  minimumSize: Size.zero,
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: const Icon(Icons.support_agent_rounded, size: 15),
                label: const Text(
                  'Need to cancel? Contact Store Support',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                ),
              ),
            ),
          ],
        ],
      ),
    ),
    );
  }
}

class _PastOrderCard extends StatelessWidget {
  const _PastOrderCard({
    required this.order,
    required this.onViewDetails,
    required this.onReorder,
  });

  final OrderSummary order;
  final VoidCallback onViewDetails;
  final VoidCallback onReorder;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final statusColor = order.isDelivered
        ? taza.mintBorder
        : (order.isCancelledOrFailed ? taza.dealRed : taza.inkMuted);
    final dateLabel = formatOrderDate(order.deliveredAt ?? order.createdAt);
    final statusLine = dateLabel.isNotEmpty
        ? '${order.displayStatus} · $dateLabel'
        : order.displayStatus;

    return TazaPressableScale(
      pressedScale: 0.985,
      child: Container(
        key: Key('past_order_card_${order.id}'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: taza.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                order.isDelivered
                    ? Icons.check_circle_rounded
                    : Icons.cancel_outlined,
                color: statusColor,
                size: 18,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  statusLine,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: AppTheme.fontFamily,
                    fontSize: 13.5,
                    fontWeight: FontWeight.w700,
                    color: taza.ink,
                    fontFeatures: TazaType.tabular,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Text(
                formatPaise(order.totalPaise),
                style: TazaType.price(size: 15.5, color: taza.ink),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              _OrderThumbStrip(lines: order.lines),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      '${order.itemCount} ${order.itemCount == 1 ? 'item' : 'items'} · #${order.number}',
                      textAlign: TextAlign.end,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TazaType.eta(
                        size: 12.5,
                        color: taza.inkMuted,
                        weight: FontWeight.w500,
                      ),
                    ),
                    if (order.hasReturn) ...[
                      const SizedBox(height: 4),
                      TazaMintBadge(
                        label: 'Return: ${order.returnStatus!}',
                        fontSize: 9.5,
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 44,
                  child: TextButton(
                    key: Key('view_order_details_btn_${order.id}'),
                    onPressed: onViewDetails,
                    style: TextButton.styleFrom(
                      backgroundColor: taza.highlightTile,
                      foregroundColor: taza.ink,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                        side: BorderSide(color: taza.border),
                      ),
                    ),
                    child: const Text(
                      'View Details',
                      style: TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: SizedBox(
                  height: 44,
                  child: OutlinedButton.icon(
                    key: Key('reorder_btn_${order.id}'),
                    onPressed: onReorder,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: taza.isDark ? taza.brand : taza.cocoa,
                      side: BorderSide(color: taza.brand, width: 1.3),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    icon: const Icon(Icons.replay_rounded, size: 17),
                    label: const Text(
                      'Reorder',
                      style: TextStyle(fontWeight: FontWeight.w800),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    ),
    );
  }
}

class _OrderThumbStrip extends StatelessWidget {
  const _OrderThumbStrip({required this.lines});

  final List<OrderLineSummary> lines;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    if (lines.isEmpty) {
      return Container(
        width: 52,
        height: 52,
        decoration: BoxDecoration(
          color: taza.pedestal,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Icon(Icons.shopping_bag_outlined, color: taza.inkMuted, size: 22),
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: lines
          .take(3)
          .map(
            (l) => Padding(
              padding: const EdgeInsets.only(right: 6),
              child: NetworkProductImage(
                imageUrl: l.imageUrl,
                width: 52,
                height: 52,
                fit: BoxFit.cover,
                padding: EdgeInsets.zero,
                borderRadius: BorderRadius.circular(12),
                backgroundColor: taza.pedestal,
              ),
            ),
          )
          .toList(),
    );
  }
}
