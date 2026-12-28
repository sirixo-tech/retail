import 'dart:collection';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/fly_to_cart.dart';
import '../core/formatters.dart';
import '../core/models.dart';
import '../core/theme.dart';
import '../core/user_toast.dart';
import '../state/app_state.dart';
import 'taza_animations.dart' show tazaIsTestBinding;
import 'taza_glass.dart';

export 'taza_animations.dart' show tazaIsTestBinding;

const int _kMaxDataImageCacheEntries = 80;
final LinkedHashMap<int, Uint8List> _decodedDataImageCache =
    LinkedHashMap<int, Uint8List>();

/// Decodes a `data:image/...;base64,...` URI into bytes with a bounded LRU
/// in-memory cache (~80 entries) for silky 60fps scrolling.
Uint8List? decodeBase64DataImage(String dataUri) {
  final trimmed = dataUri.trim();
  if (!trimmed.toLowerCase().startsWith('data:image/')) return null;
  final commaIdx = trimmed.indexOf(',');
  if (commaIdx <= 0 || commaIdx >= trimmed.length - 1) return null;
  final header = trimmed.substring(0, commaIdx).toLowerCase();
  if (!header.contains(';base64')) return null;

  final cacheKey = Object.hash(trimmed.length, trimmed.hashCode);
  final cached = _decodedDataImageCache.remove(cacheKey);
  if (cached != null) {
    _decodedDataImageCache[cacheKey] = cached;
    return cached;
  }

  try {
    final rawB64 = trimmed.substring(commaIdx + 1).replaceAll(RegExp(r'\s+'), '');
    if (rawB64.isEmpty) return null;
    final bytes = base64Decode(rawB64);
    if (bytes.isEmpty) return null;
    if (_decodedDataImageCache.length >= _kMaxDataImageCacheEntries) {
      _decodedDataImageCache.remove(_decodedDataImageCache.keys.first);
    }
    _decodedDataImageCache[cacheKey] = bytes;
    return bytes;
  } catch (_) {
    return null;
  }
}

/// Crisp product / store image that supports:
/// - `data:image/...;base64,...` inline images (decoded & cached in memory)
/// - Relative backend upload paths (`/api/v1/public/asset/storage/...`, `/branding/...`)
/// - Absolute `http://` and `https://` URLs
/// Renders a warm-stone Taza pedestal fallback when empty or failing to load.
class NetworkProductImage extends StatelessWidget {
  const NetworkProductImage({
    super.key,
    this.imageUrl,
    this.fit = BoxFit.contain,
    this.borderRadius = const BorderRadius.all(Radius.circular(12)),
    this.fallbackIcon = Icons.shopping_bag_outlined,
    this.accentColor = TazaColors.brandBurntOrange,
    this.backgroundColor,
    this.padding = EdgeInsets.zero,
    this.width,
    this.height,
  });

  final String? imageUrl;
  final BoxFit fit;
  final BorderRadius borderRadius;
  final IconData fallbackIcon;
  final Color accentColor;
  final Color? backgroundColor;
  final EdgeInsetsGeometry padding;
  final double? width;
  final double? height;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final bg = backgroundColor ?? taza.pedestal;
    final baseUrl = AppStateScope.maybeOf(context)?.apiBaseUrl;
    final resolved = resolveMediaUrl(imageUrl, baseUrl);

    final placeholder = Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: bg,
        borderRadius: borderRadius,
      ),
      child: Center(
        child: Icon(
          fallbackIcon,
          color: taza.inkMuted.withValues(alpha: 0.65),
          size: 26,
        ),
      ),
    );

    if (resolved == null || resolved.isEmpty) {
      return placeholder;
    }

    if (resolved.toLowerCase().startsWith('data:image/')) {
      final bytes = decodeBase64DataImage(resolved);
      if (bytes == null) return placeholder;
      return ClipRRect(
        borderRadius: borderRadius,
        child: Container(
          width: width,
          height: height,
          color: bg,
          padding: padding,
          child: Image.memory(
            bytes,
            width: width,
            height: height,
            fit: fit,
            gaplessPlayback: true,
            errorBuilder: (_, _, _) => placeholder,
          ),
        ),
      );
    }

    if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) {
      return placeholder;
    }

    return ClipRRect(
      borderRadius: borderRadius,
      child: Container(
        width: width,
        height: height,
        color: bg,
        padding: padding,
        child: Image.network(
          resolved,
          width: width,
          height: height,
          fit: fit,
          errorBuilder: (_, _, _) => placeholder,
          loadingBuilder: (context, child, loadingProgress) {
            if (loadingProgress == null) return child;
            return placeholder;
          },
        ),
      ),
    );
  }
}

/// Taza signature soft-mint bordered pill (`% OFF`, `Save ₹3`, `FREE`, delivery badge).
class TazaMintBadge extends StatelessWidget {
  const TazaMintBadge({
    super.key,
    required this.label,
    this.icon,
    this.fontSize = 10.5,
    this.padding = const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
  });

  final String label;
  final IconData? icon;
  final double fontSize;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: taza.mintBg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: taza.mintBorder, width: 1),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: fontSize + 1.5, color: taza.mintText),
            const SizedBox(width: 3),
          ],
          Text(
            label,
            style: TazaType.badge(
              size: fontSize,
              color: taza.mintText,
            ),
          ),
        ],
      ),
    );
  }
}

/// Taza tactile `ADD` ↔ `− qty +` spring stepper with tabular numeral counter.
class AnimatedAddStepper extends StatelessWidget {
  const AnimatedAddStepper({
    super.key,
    required this.qty,
    required this.onAdd,
    required this.onIncrement,
    required this.onDecrement,
    this.accentColor,
    this.inStock = true,
    this.hasVariants = false,
    this.compact = false,
    this.sourceKey,
  });

  final int qty;
  final VoidCallback onAdd;
  final VoidCallback onIncrement;
  final VoidCallback onDecrement;
  final Color? accentColor;
  final bool inStock;
  final bool hasVariants;
  final bool compact;
  final GlobalKey? sourceKey;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final brand = accentColor ?? taza.brand;

    if (!inStock) {
      return Container(
        height: compact ? 28 : 34,
        padding: const EdgeInsets.symmetric(horizontal: 8),
        decoration: BoxDecoration(
          color: taza.pedestal,
          borderRadius: BorderRadius.circular(9),
          border: Border.all(color: taza.border),
        ),
        alignment: Alignment.center,
        child: Text(
          'Out of stock',
          style: TazaType.badge(
            size: compact ? 9 : 10,
            color: taza.inkMuted,
            weight: FontWeight.w700,
          ),
        ),
      );
    }

    final height = compact ? 28.0 : 34.0;
    return AnimatedSize(
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 220),
        transitionBuilder: (child, anim) => ScaleTransition(
          scale: anim.drive(CurveTween(curve: Curves.easeOutBack)),
          child: FadeTransition(opacity: anim, child: child),
        ),
        child: qty <= 0
            ? GestureDetector(
                key: sourceKey ?? const ValueKey('add_btn'),
                onTap: () {
                  HapticFeedback.lightImpact();
                  onAdd();
                },
                child: Container(
                  height: height,
                  padding: EdgeInsets.symmetric(horizontal: compact ? 10 : 14),
                  decoration: BoxDecoration(
                    color: taza.surface,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: brand, width: 1.5),
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: taza.isDark ? 0.22 : 0.08),
                        blurRadius: 6,
                        offset: const Offset(0, 2),
                      ),
                    ],
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    hasVariants ? 'OPTIONS' : 'ADD',
                    style: TazaType.badge(
                      size: compact ? 11 : 12.5,
                      color: brand,
                      weight: FontWeight.w800,
                    ),
                  ),
                ),
              )
            : Container(
                key: const ValueKey('stepper_pill'),
                height: height,
                decoration: BoxDecoration(
                  color: brand,
                  borderRadius: BorderRadius.circular(10),
                  boxShadow: [
                    BoxShadow(
                      color: brand.withValues(alpha: 0.28),
                      blurRadius: 8,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    InkWell(
                      onTap: () {
                        HapticFeedback.lightImpact();
                        onDecrement();
                      },
                      borderRadius: const BorderRadius.horizontal(left: Radius.circular(10)),
                      child: Padding(
                        padding: EdgeInsets.symmetric(horizontal: compact ? 6 : 8),
                        child: const Icon(Icons.remove_rounded, color: Colors.white, size: 15),
                      ),
                    ),
                    Padding(
                      padding: EdgeInsets.symmetric(horizontal: compact ? 4 : 6),
                      child: AnimatedSwitcher(
                        duration: const Duration(milliseconds: 160),
                        child: Text(
                          '$qty',
                          key: ValueKey('qty_$qty'),
                          style: TazaType.price(
                            size: compact ? 11.5 : 13,
                            color: Colors.white,
                            weight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ),
                    InkWell(
                      onTap: () {
                        HapticFeedback.lightImpact();
                        onIncrement();
                      },
                      borderRadius: const BorderRadius.horizontal(right: Radius.circular(10)),
                      child: Padding(
                        padding: EdgeInsets.symmetric(horizontal: compact ? 6 : 8),
                        child: const Icon(Icons.add_rounded, color: Colors.white, size: 15),
                      ),
                    ),
                  ],
                ),
              ),
      ),
    );
  }
}

/// Crisp left-to-right metallic shimmer sweep placeholder on neutral surfaces.
class TazaShimmerBox extends StatefulWidget {
  const TazaShimmerBox({
    super.key,
    this.width,
    required this.height,
    this.borderRadius = 14,
  });

  final double? width;
  final double height;
  final double borderRadius;

  @override
  State<TazaShimmerBox> createState() => _TazaShimmerBoxState();
}

class _TazaShimmerBoxState extends State<TazaShimmerBox>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1350),
    );
    if (!tazaIsTestBinding()) {
      _ctrl.repeat();
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final baseColor =
        taza.isDark ? const Color(0xFF1E222A) : const Color(0xFFECEFF3);
    final highlightColor =
        taza.isDark ? const Color(0xFF2B313D) : const Color(0xFFFAFBFC);

    return AnimatedBuilder(
      animation: _ctrl,
      builder: (_, _) {
        final slide = -1.6 + (_ctrl.value * 3.2);
        return Container(
          width: widget.width,
          height: widget.height,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(widget.borderRadius),
            gradient: LinearGradient(
              begin: Alignment(slide - 0.8, -0.25),
              end: Alignment(slide + 0.8, 0.25),
              colors: [baseColor, highlightColor, baseColor],
              stops: const [0.15, 0.5, 0.85],
            ),
          ),
        );
      },
    );
  }
}

/// Multi-store cart guard dialog when adding an item from a different store.
Future<bool> showStoreSwitchDialog(
  BuildContext context, {
  required String currentStoreName,
  required String newStoreName,
}) async {
  final result = await showTazaModalDialog<bool>(
    context: context,
    title: 'Switch store & clear cart?',
    subtitle:
        'Your cart currently has items from $currentStoreName. Switching to $newStoreName will clear your current cart so your order delivers cleanly from one store.',
    icon: Icons.storefront_rounded,
    cancelLabel: 'Keep Current Cart',
    confirmLabel: 'Switch & Clear Cart',
    cancelResult: false,
    confirmResult: true,
  );
  return result == true;
}

class EmptyStateView extends StatelessWidget {
  const EmptyStateView({
    super.key,
    required this.icon,
    required this.title,
    required this.subtitle,
    this.ctaLabel,
    this.onCtaPressed,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final String? ctaLabel;
  final VoidCallback? onCtaPressed;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 380),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 36),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 78,
                height: 78,
                decoration: BoxDecoration(
                  color: taza.highlightTile,
                  shape: BoxShape.circle,
                  border: Border.all(color: taza.border, width: 1.2),
                ),
                child: Icon(icon, size: 32, color: taza.brand),
              ),
              const SizedBox(height: 18),
              Text(
                title,
                textAlign: TextAlign.center,
                style: TazaType.sectionTitle(size: 19, color: taza.ink),
              ),
              const SizedBox(height: 8),
              Text(
                subtitle,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 13.5,
                  height: 1.45,
                  color: taza.inkMuted,
                ),
              ),
              if (ctaLabel != null && onCtaPressed != null) ...[
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: onCtaPressed,
                  style: FilledButton.styleFrom(
                    backgroundColor: taza.brand,
                    foregroundColor: Colors.white,
                    minimumSize: const Size(150, 46),
                    padding: const EdgeInsets.symmetric(horizontal: 22),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  child: Text(ctaLabel!),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class SectionHeader extends StatelessWidget {
  const SectionHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.badge,
    this.actionLabel,
    this.onAction,
  });

  final String title;
  final String? subtitle;
  final Widget? badge;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Flexible(
                    child: Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TazaType.sectionTitle(size: 18, color: taza.ink),
                    ),
                  ),
                  if (badge != null) ...[
                    const SizedBox(width: 8),
                    badge!,
                  ],
                ],
              ),
              if (subtitle != null) ...[
                const SizedBox(height: 2),
                Text(subtitle!, style: Theme.of(context).textTheme.bodySmall),
              ],
            ],
          ),
        ),
        if (actionLabel != null && onAction != null)
          TextButton(
            onPressed: onAction,
            style: TextButton.styleFrom(
              foregroundColor: taza.cocoa,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              minimumSize: Size.zero,
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: Text(
              actionLabel!,
              style: TextStyle(
                fontFamily: AppTheme.fontFamily,
                fontWeight: FontWeight.w700,
                fontSize: 13,
                color: taza.isDark ? taza.brand : taza.cocoa,
              ),
            ),
          ),
      ],
    );
  }
}

IconData categoryIconFor(String category) {
  final lower = category.toLowerCase();
  if (lower.contains('grocer') || lower.contains('supermarket') || lower.contains('veg')) {
    return Icons.local_grocery_store_rounded;
  }
  if (lower.contains('fashion') || lower.contains('apparel') || lower.contains('cloth')) {
    return Icons.checkroom_rounded;
  }
  if (lower.contains('electr') || lower.contains('mobile') || lower.contains('tech')) {
    return Icons.devices_other_rounded;
  }
  if (lower.contains('pharm') || lower.contains('med') || lower.contains('health')) {
    return Icons.local_pharmacy_rounded;
  }
  if (lower.contains('bak') || lower.contains('cafe') || lower.contains('sweet')) {
    return Icons.bakery_dining_rounded;
  }
  return Icons.storefront_rounded;
}

/// Shared helper to add an item to cart while gracefully enforcing the
/// multi-store cart switch dialog.
Future<bool> addItemWithStoreGuard({
  required BuildContext context,
  required AppState appState,
  required ProductItem item,
  required MarketplaceStore store,
  int qty = 1,
  String? selectedSize,
  String? selectedColor,
}) async {
  if (!appState.wouldConflictStore(store.slug)) {
    final cap = item.maxOrderQty;
    final currentQty = appState.qtyInCart(
      item.id,
      size: selectedSize,
      color: selectedColor,
    );
    if (cap != null && currentQty >= cap) {
      UserToast.warning('Only $cap available in stock');
      return false;
    }
  }
  final res = appState.addToCart(
    item,
    store,
    qty: qty,
    selectedSize: selectedSize,
    selectedColor: selectedColor,
  );
  if (res == CartAddResult.needsStoreSwitch) {
    if (!context.mounted) return false;
    final confirmed = await showStoreSwitchDialog(
      context,
      currentStoreName: appState.cartStore?.name ?? 'another store',
      newStoreName: store.name,
    );
    if (!confirmed) return false;
    appState.addToCart(
      item,
      store,
      qty: qty,
      selectedSize: selectedSize,
      selectedColor: selectedColor,
      forceSwitch: true,
    );
    return true;
  }
  return true;
}

/// Shared Taza Variant Picker Bottom Sheet — opens from ANY multi-variant
/// product card (Home, Storefront, Buy Again, Search, Product Detail, Cart)
/// with live per-variant `ADD` / `− qty +` steppers!
Future<void> showTazaVariantPickerSheet(
  BuildContext context, {
  required ProductItem item,
  required MarketplaceStore store,
}) async {
  final state = AppStateScope.of(context);
  final taza = context.taza;

  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) {
      return AnimatedBuilder(
        animation: state,
        builder: (_, _) {
          return ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.of(ctx).size.height * 0.72,
            ),
            child: TazaGlassSurface(
              borderRadius:
                  const BorderRadius.vertical(top: Radius.circular(24)),
              child: Material(
                color: Colors.transparent,
                child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 26),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Center(
                      child: Container(
                        width: 40,
                        height: 4,
                        decoration: BoxDecoration(
                          color: taza.border,
                          borderRadius: BorderRadius.circular(99),
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                item.variantParentName ?? item.name,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.sectionTitle(
                                  size: 18,
                                  color: taza.ink,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                'Choose pack size / variant',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        IconButton(
                          onPressed: () => Navigator.of(ctx).pop(),
                          icon: Icon(Icons.close_rounded, color: taza.inkMuted),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Flexible(
                      child: SingleChildScrollView(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: item.variants.map((v) {
                            final disc = discountPercent(
                              v.mrpPaise,
                              v.sellingPricePaise,
                            );
                            final variantItem = item.copyWith(
                              id: v.itemId,
                              sellingPricePaise: v.sellingPricePaise,
                              mrpPaise: v.mrpPaise,
                              variantLabel: v.label,
                              unitShort: v.unitShort ?? v.label,
                              imageUrl: v.imageUrl ?? item.imageUrl,
                              gallery: v.gallery.isNotEmpty
                                  ? v.gallery
                                  : item.gallery,
                              inStock: v.inStock,
                            );
                            final qty = state.qtyInCart(v.itemId);
                            return Padding(
                              padding: const EdgeInsets.only(bottom: 10),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 14,
                                  vertical: 12,
                                ),
                                decoration: BoxDecoration(
                                  color: qty > 0 ? taza.peachSoft : taza.canvas,
                                  borderRadius: BorderRadius.circular(14),
                                  border: Border.all(
                                    color: qty > 0 ? taza.brand : taza.border,
                                    width: qty > 0 ? 1.5 : 1,
                                  ),
                                ),
                                child: Row(
                                  children: [
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            v.label,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                              fontWeight: FontWeight.w800,
                                              fontSize: 14,
                                              color: taza.ink,
                                            ),
                                          ),
                                          const SizedBox(height: 3),
                                          Wrap(
                                            crossAxisAlignment:
                                                WrapCrossAlignment.center,
                                            spacing: 6,
                                            runSpacing: 4,
                                            children: [
                                              Text(
                                                formatPaise(
                                                    v.sellingPricePaise),
                                                style: TazaType.price(
                                                  size: 14,
                                                  color: taza.ink,
                                                ),
                                              ),
                                              if (state.showMrpStrike &&
                                                  v.mrpPaise != null &&
                                                  v.mrpPaise! >
                                                      v.sellingPricePaise)
                                                Text(
                                                  formatPaise(v.mrpPaise!),
                                                  key: Key('variant_sheet_mrp_${v.label}'),
                                                  style: TazaType.mrp(
                                                    size: 12,
                                                    color: taza.inkMuted,
                                                  ),
                                                ),
                                              if (state.showDiscountBadge && disc != null)
                                                TazaMintBadge(
                                                  label: '$disc% OFF',
                                                  fontSize: 9.5,
                                                ),
                                            ],
                                          ),
                                        ],
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Builder(
                                      builder: (btnCtx) {
                                        final addBtnKey = GlobalKey();
                                        return AnimatedAddStepper(
                                          key: Key('variant_sheet_add_${v.label}'),
                                          sourceKey: addBtnKey,
                                          qty: qty,
                                          inStock: v.inStock,
                                          onAdd: () async {
                                            final ok = await addItemWithStoreGuard(
                                              context: ctx,
                                              appState: state,
                                              item: variantItem,
                                              store: store,
                                            );
                                            if (ok && btnCtx.mounted) {
                                              FlyToCartAnimator.launch(
                                                btnCtx,
                                                sourceKey: addBtnKey,
                                                accentColor: TazaColors.emeraldCart,
                                              );
                                              UserToast.success(
                                                'Added ${v.label} to cart',
                                              );
                                            }
                                          },
                                          onIncrement: () {
                                            final cap = variantItem.maxOrderQty;
                                            if (cap != null && qty >= cap) {
                                              UserToast.warning(
                                                'Only $cap available in stock',
                                              );
                                              return;
                                            }
                                            state.addToCart(variantItem, store);
                                          },
                                          onDecrement: () {
                                            state.decrementItem(v.itemId);
                                          },
                                        );
                                      },
                                    ),
                                  ],
                                ),
                              ),
                            );
                          }).toList(),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              ),
            ),
          );
        },
      );
    },
  );
}
