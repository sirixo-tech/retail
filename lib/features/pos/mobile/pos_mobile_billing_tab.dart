import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_breakpoints.dart';
import '../../../core/theme.dart';
import '../../../services/scale_service.dart';
import '../../../widgets/pos_error_state.dart';
import '../state/pos_workspace_controller.dart';

/// Dedicated `< 600 dp` Mobile Sell / Catalog Tab (`F-44`):
///  - Search input with instant Enter/HID barcode scan support
///  - 1-tap Camera Barcode/QR Scan button (visible on Android/iOS, hidden on Windows/Web)
///  - Horizontal scrollable category & quick-filter chips (All, Popular, Weigh, Categories, Brand)
///  - 2-column (`360–479 dp`) / 3-column (`>= 480 dp`) thumb-friendly product card grid
///    with dynamic `textScaler`-safe heights, price/stock badges, quick `+`, and cart quantity overlay
class PosMobileBillingTab extends StatelessWidget {
  final PosWorkspaceController controller;
  final PosWorkspaceActions actions;

  const PosMobileBillingTab({
    super.key,
    required this.controller,
    required this.actions,
  });

  static const List<Color> _cardAccentPalette = [
    Color(0xFF7C3AED),
    Color(0xFF2563EB),
    Color(0xFF059669),
    Color(0xFFD97706),
    Color(0xFFDB2777),
    Color(0xFF0891B2),
    Color(0xFF4F46E5),
    Color(0xFFEA580C),
  ];

  Color _accentForSeed(String seed) {
    if (seed.isEmpty) return PosTheme.accentViolet;
    var hash = 0;
    for (var i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.codeUnitAt(i)) & 0x7FFFFFFF;
    }
    return _cardAccentPalette[hash % _cardAccentPalette.length];
  }

  @override
  Widget build(BuildContext context) {
    final groups = controller.filteredGroups;
    final showCameraBtn = PosBreakpoints.supportsCameraScanner;
    final textScale =
        MediaQuery.textScalerOf(context).scale(1.0).clamp(1.0, 1.45);
    final hasCartItems = controller.cart.isNotEmpty;

    return Column(
      children: [
        // Search Bar + Optional Camera Barcode/QR Scan Button
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
          child: Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: TextField(
                    key: const Key('mobile-search-input'),
                    controller: controller.searchCtrl,
                    focusNode: controller.searchFocus,
                    textInputAction: TextInputAction.search,
                    onChanged: (_) => controller.onSearchChanged(),
                    onSubmitted: actions.onBarcodeSubmitted,
                    style: const TextStyle(fontSize: 14),
                    decoration: InputDecoration(
                      hintText: 'Search product, SKU, barcode...',
                      filled: true,
                      fillColor: PosTheme.surfaceOf(context),
                      prefixIcon: Icon(
                        Icons.search_rounded,
                        size: 20,
                        color: PosTheme.mutedInkOf(context),
                      ),
                      suffixIcon: controller.searchCtrl.text.isNotEmpty
                          ? IconButton(
                              key: const Key('mobile-search-clear-btn'),
                              tooltip: 'Clear search',
                              constraints: const BoxConstraints(
                                minWidth: 48,
                                minHeight: 48,
                              ),
                              icon: const Icon(Icons.close_rounded, size: 18),
                              onPressed: controller.clearSearch,
                            )
                          : null,
                      contentPadding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 12,
                      ),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(
                          color: PosTheme.borderOf(context),
                        ),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(
                          color: PosTheme.borderOf(context),
                        ),
                      ),
                      focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: const BorderSide(
                          color: PosTheme.accentViolet,
                          width: 1.6,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              if (showCameraBtn) ...[
                const SizedBox(width: 8),
                Tooltip(
                  message: 'Scan Barcode / Kiosk QR',
                  child: Material(
                    color: Colors.transparent,
                    child: InkWell(
                      key: const Key('mobile-camera-scan-btn'),
                      onTap: actions.onOpenCameraScanner,
                      borderRadius: BorderRadius.circular(14),
                      child: Ink(
                        width: 48,
                        height: 48,
                        decoration: BoxDecoration(
                          gradient: PosTheme.brandGradient,
                          borderRadius: BorderRadius.circular(14),
                          boxShadow: [
                            BoxShadow(
                              color: PosTheme.accentViolet.withValues(
                                alpha: 0.28,
                              ),
                              blurRadius: 10,
                              offset: const Offset(0, 3),
                            ),
                          ],
                        ),
                        child: const Icon(
                          Icons.qr_code_scanner_rounded,
                          color: Colors.white,
                          size: 22,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),

        // Horizontal Scrollable Category & Quick Filter Chips Rail
        SizedBox(
          height: (48 * textScale).clamp(48.0, 62.0),
          child: ListView(
            key: const Key('mobile-category-chips'),
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
            children: [
              _filterChip(
                context,
                key: const Key('mobile-cat-all'),
                label: 'All',
                icon: Icons.apps_rounded,
                active:
                    controller.selectedCategoryId == null &&
                    !controller.popularOnly,
                accent: PosTheme.accentViolet,
                onTap: controller.selectAllCategories,
              ),
              const SizedBox(width: 8),
              _filterChip(
                context,
                key: const Key('mobile-cat-popular'),
                label: 'Popular',
                icon: Icons.local_fire_department_rounded,
                active:
                    controller.popularOnly &&
                    controller.selectedCategoryId == null,
                accent: PosTheme.emerald,
                onTap: () => controller.togglePopularOnly(
                  clearCategoryWhenActive: true,
                ),
              ),
              const SizedBox(width: 8),
              ValueListenableBuilder<PosScaleState>(
                valueListenable: PosScaleService.instance.state,
                builder: (ctx, scale, _) => _filterChip(
                  ctx,
                  key: const Key('mobile-weigh-chip'),
                  label: scale.connected
                      ? '${scale.liveWeightKg.toStringAsFixed(2)} kg'
                      : 'Weigh',
                  icon: Icons.scale_outlined,
                  active: scale.connected,
                  accent: PosTheme.emerald,
                  onTap: actions.onOpenWeighDialog,
                ),
              ),
              if (controller.brands.isNotEmpty) ...[
                const SizedBox(width: 8),
                _filterChip(
                  context,
                  key: const Key('mobile-brand-chip'),
                  label: controller.selectedBrandId == null
                      ? 'Brands'
                      : (controller.brands
                              .where((b) => b.id == controller.selectedBrandId)
                              .firstOrNull
                              ?.name ??
                          'Brand'),
                  icon: Icons.sell_outlined,
                  active: controller.selectedBrandId != null,
                  accent: PosTheme.sky,
                  onTap: actions.onOpenBrandDrawer,
                ),
              ],
              for (final cat in controller.categories) ...[
                const SizedBox(width: 8),
                _filterChip(
                  context,
                  key: ValueKey('mobile-cat-${cat.id}'),
                  label: cat.name,
                  active: controller.selectedCategoryId == cat.id,
                  accent: _accentForSeed(
                    cat.id.isNotEmpty ? cat.id : cat.name,
                  ),
                  onTap: () => controller.toggleCategory(cat.id),
                ),
              ],
            ],
          ),
        ),

        // Product Grid (2-col on 360..479 dp, 3-col on >= 480 dp)
        Expanded(
          child: controller.loading
              ? const Center(child: CircularProgressIndicator())
              : groups.isEmpty
                  ? _buildEmptyState(context)
                  : RefreshIndicator(
                      onRefresh: () =>
                          controller.syncBootstrapAndCatalog(fullReload: true),
                      child: LayoutBuilder(
                        builder: (ctx, box) {
                          final cols =
                              box.maxWidth >= PosBreakpoints.mobileThreeColMin
                                  ? 3
                                  : 2;
                          final style =
                              controller.appearanceConfig.productCardStyle;
                          final isColorStyle =
                              style != PosProductCardStyle.images;
                          final baseExtent = isColorStyle ? 136.0 : 188.0;
                          final mainAxisExtent =
                              (baseExtent * textScale).clamp(baseExtent, 260.0);

                          return GridView.builder(
                            key: const Key('mobile-product-grid'),
                            keyboardDismissBehavior:
                                ScrollViewKeyboardDismissBehavior.onDrag,
                            padding: EdgeInsets.fromLTRB(
                              12,
                              6,
                              12,
                              hasCartItems ? 84 : 16,
                            ),
                            itemCount: groups.length,
                            gridDelegate:
                                SliverGridDelegateWithFixedCrossAxisCount(
                              crossAxisCount: cols,
                              crossAxisSpacing: 10,
                              mainAxisSpacing: 10,
                              mainAxisExtent: mainAxisExtent,
                            ),
                            itemBuilder: (ctx, i) => _MobileProductCard(
                              group: groups[i],
                              controller: controller,
                              accent: _accentForSeed(
                                groups[i].primary.categoryId ??
                                    groups[i].primary.category ??
                                    groups[i].primary.sku,
                              ),
                              isColorStyle: isColorStyle,
                              onTap: () =>
                                  actions.onProductCardTapped(groups[i]),
                            ),
                          );
                        },
                      ),
                    ),
        ),
      ],
    );
  }

  Widget _filterChip(
    BuildContext context, {
    Key? key,
    required String label,
    IconData? icon,
    required bool active,
    required Color accent,
    required VoidCallback onTap,
  }) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        key: key,
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: Container(
          constraints: const BoxConstraints(minHeight: 40),
          padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 8),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            gradient: active ? PosTheme.brandGradient : null,
            color: active ? null : PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(999),
            border: active
                ? null
                : Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null) ...[
                Icon(
                  icon,
                  size: 15,
                  color: active ? Colors.white : accent,
                ),
                const SizedBox(width: 5),
              ] else ...[
                Container(
                  width: 8,
                  height: 8,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: active ? Colors.white : accent,
                  ),
                ),
                const SizedBox(width: 6),
              ],
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  color: active ? Colors.white : PosTheme.inkOf(context),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildEmptyState(BuildContext context) {
    final hasActiveFilters = controller.selectedCategoryId != null ||
        controller.selectedBrandId != null ||
        controller.popularOnly ||
        controller.searchCtrl.text.trim().isNotEmpty;

    if (hasActiveFilters || controller.catalog.isNotEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.inventory_2_outlined,
                size: 44,
                color: PosTheme.mutedInkOf(context).withValues(alpha: 0.45),
              ),
              const SizedBox(height: 10),
              Text(
                'No matching products found.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              if (hasActiveFilters) ...[
                const SizedBox(height: 8),
                SizedBox(
                  height: 48,
                  child: TextButton(
                    onPressed: controller.clearFilters,
                    child: const Text('Clear Filters'),
                  ),
                ),
              ],
            ],
          ),
        ),
      );
    }

    if (controller.bootstrapError != null) {
      return Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: PosErrorState(
            key: const ValueKey('mobile-bootstrap-error-state'),
            error: controller.bootstrapError,
            compact: true,
            retryLabel: 'Retry Sync',
            onRetry: () => controller.syncBootstrapAndCatalog(fullReload: true),
          ),
        ),
      );
    }

    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: PosTheme.borderOf(context)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 52,
                  height: 52,
                  decoration: BoxDecoration(
                    color: PosTheme.accentFaintOf(context),
                    borderRadius: BorderRadius.circular(15),
                    border: Border.all(color: PosTheme.accentSoftOf(context)),
                  ),
                  child: const Icon(
                    Icons.storefront_rounded,
                    size: 26,
                    color: PosTheme.accentViolet,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                'Your store catalog is empty',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                  color: PosTheme.inkOf(context),
                ),
              ),
              const SizedBox(height: 6),
              Text(
                'Add your first product or load demo retail products to start billing right away.',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 12.5,
                  height: 1.4,
                  color: PosTheme.mutedInkOf(context),
                ),
              ),
              const SizedBox(height: 16),
              SizedBox(
                height: 48,
                child: ElevatedButton.icon(
                  key: const ValueKey('empty-catalog-add-first-btn'),
                  onPressed: controller.seedingDemo
                      ? null
                      : actions.onOpenProducts,
                  icon: const Icon(Icons.add_rounded, size: 18),
                  label: const Text('Add First Product'),
                ),
              ),
              const SizedBox(height: 10),
              SizedBox(
                height: 48,
                child: OutlinedButton.icon(
                  key: const ValueKey('empty-catalog-seed-demo-btn'),
                  onPressed: controller.seedingDemo
                      ? null
                      : actions.onSeedDemoCatalog,
                  icon: controller.seedingDemo
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(
                          Icons.bolt_rounded,
                          size: 17,
                          color: PosTheme.emerald,
                        ),
                  label: Text(
                    controller.seedingDemo
                        ? 'Loading Demo Products...'
                        : 'Load Demo Products',
                    style: const TextStyle(
                      color: PosTheme.emerald,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  style: OutlinedButton.styleFrom(
                    side: const BorderSide(color: PosTheme.emeraldBorder),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MobileProductCard extends StatelessWidget {
  final PosProductCardGroup group;
  final PosWorkspaceController controller;
  final Color accent;
  final bool isColorStyle;
  final VoidCallback onTap;

  const _MobileProductCard({
    required this.group,
    required this.controller,
    required this.accent,
    required this.isColorStyle,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final item = group.primary;
    final oos = group.allOutOfStock;
    final inCartQty = controller.qtyInCartForGroup(group);
    final inCart = inCartQty > 0;
    final dark = PosTheme.isDark(context);
    final displayStock =
        group.totalOnHand < -0.0001 ? group.totalOnHand : group.totalAvailableStock;
    final stock = PosFormat.stockDisplay(
      displayStock,
      trackStock: item.trackStock,
      isAvailable: !oos,
    );
    final priceLabel =
        group.hasMultipleVariants && group.minPricePaise != group.maxPricePaise
            ? '${PosFormat.inr(group.minPricePaise)}+'
            : (item.isWeighable
                ? '${PosFormat.inr(item.sellingPricePaise)}/kg'
                : PosFormat.inr(item.sellingPricePaise));

    final imgUrl = isColorStyle
        ? null
        : resolveMediaUrl(controller.session.baseUrl, item.imageUrl);

    return Material(
      color: Colors.transparent,
      child: InkWell(
        key: ValueKey('mobile-product-card-${item.id}'),
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 140),
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            color: PosTheme.surfaceOf(context),
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: inCart
                  ? PosTheme.accentViolet
                  : PosTheme.borderOf(context),
              width: inCart ? 1.8 : 1,
            ),
            boxShadow: [
              if (!dark)
                BoxShadow(
                  color: inCart
                      ? PosTheme.accentViolet.withValues(alpha: 0.12)
                      : Colors.black.withValues(alpha: 0.03),
                  blurRadius: inCart ? 12 : 6,
                  offset: const Offset(0, 2),
                ),
            ],
          ),
          child: Opacity(
            opacity: oos ? 0.68 : 1.0,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (isColorStyle)
                  Container(height: 4, color: oos ? PosTheme.rose : accent)
                else
                  Expanded(
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        if (imgUrl != null)
                          Image.network(
                            imgUrl,
                            fit: BoxFit.cover,
                            errorBuilder: (_, _, _) =>
                                _monogramHeader(context, item, dark),
                          )
                        else
                          _monogramHeader(context, item, dark),
                        // Top-left status badge (OOS / Weight / Variants / Popular)
                        Positioned(
                          top: 6,
                          left: 6,
                          child: _statusBadge(stock, oos, item, group),
                        ),
                        // Top-right in-cart qty badge overlay
                        if (inCart)
                          Positioned(
                            top: 6,
                            right: 6,
                            child: _inCartBadge(inCartQty),
                          ),
                      ],
                    ),
                  ),

                // Content area (name, stock caption, price + quick `+`)
                Expanded(
                  flex: isColorStyle ? 1 : 0,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (isColorStyle) ...[
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  (item.category ?? item.brand ?? 'RETAIL')
                                      .toUpperCase(),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 9.5,
                                    fontWeight: FontWeight.w800,
                                    letterSpacing: 0.5,
                                    color: accent,
                                  ),
                                ),
                              ),
                              if (inCart)
                                _inCartBadge(inCartQty)
                              else if (oos)
                                _pillBadge('OOS', PosTheme.rose, Colors.white),
                            ],
                          ),
                          const SizedBox(height: 4),
                        ],
                        Text(
                          group.displayName,
                          maxLines: isColorStyle ? 2 : 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 13,
                            height: 1.2,
                            fontWeight: FontWeight.w800,
                            color: PosTheme.inkOf(context),
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          stock.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 10.5,
                            fontWeight:
                                oos ? FontWeight.w700 : FontWeight.w500,
                            color: oos
                                ? PosTheme.rose
                                : PosTheme.mutedInkOf(context),
                          ),
                        ),
                        if (isColorStyle) const Spacer() else const SizedBox(height: 6),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            Expanded(
                              child: Text(
                                priceLabel,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w900,
                                  color: PosTheme.accentViolet,
                                  fontFeatures: [FontFeature.tabularFigures()],
                                ),
                              ),
                            ),
                            const SizedBox(width: 4),
                            Container(
                              width: 30,
                              height: 30,
                              decoration: BoxDecoration(
                                color: oos
                                    ? PosTheme.mutedSurfaceOf(context)
                                    : (inCart
                                        ? PosTheme.accentViolet
                                        : (dark
                                            ? PosTheme.accentViolet
                                                .withValues(alpha: 0.22)
                                            : PosTheme.accentFaint)),
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Icon(
                                oos ? Icons.block_rounded : Icons.add_rounded,
                                size: 17,
                                color: oos
                                    ? PosTheme.mutedInkOf(context)
                                    : (inCart
                                        ? Colors.white
                                        : PosTheme.accentViolet),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _monogramHeader(BuildContext context, PosItem item, bool dark) {
    return Container(
      color: accent.withValues(alpha: dark ? 0.2 : 0.1),
      child: Center(
        child: Text(
          item.monogram,
          style: TextStyle(
            fontSize: 22,
            fontWeight: FontWeight.w900,
            color: accent,
            letterSpacing: 0.4,
          ),
        ),
      ),
    );
  }

  Widget _statusBadge(
    PosStockDisplay stock,
    bool oos,
    PosItem item,
    PosProductCardGroup group,
  ) {
    if (oos) {
      return _pillBadge('OOS', PosTheme.rose, Colors.white);
    }
    if (item.isWeighable) {
      return _pillBadge('kg', const Color(0xFF0F172A), Colors.white);
    }
    if (group.hasMultipleVariants) {
      return _pillBadge(
        '${group.variants.length} opts',
        PosTheme.accentFaint,
        PosTheme.accentViolet,
      );
    }
    if (group.anyPopular) {
      return _pillBadge('Popular', PosTheme.emeraldBg, PosTheme.emerald);
    }
    return const SizedBox.shrink();
  }

  Widget _inCartBadge(double qty) {
    return Container(
      key: ValueKey('mobile-card-qty-badge-${group.primary.id}'),
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
      decoration: BoxDecoration(
        color: PosTheme.accentViolet,
        borderRadius: BorderRadius.circular(999),
        boxShadow: [
          BoxShadow(
            color: PosTheme.accentViolet.withValues(alpha: 0.35),
            blurRadius: 6,
          ),
        ],
      ),
      child: Text(
        PosFormat.qty(qty),
        style: const TextStyle(
          color: Colors.white,
          fontSize: 10.5,
          fontWeight: FontWeight.w900,
          fontFeatures: [FontFeature.tabularFigures()],
        ),
      ),
    );
  }

  Widget _pillBadge(String label, Color bg, Color fg) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: fg,
          fontSize: 9.5,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}
