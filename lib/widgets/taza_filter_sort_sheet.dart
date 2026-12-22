import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/formatters.dart';
import '../core/models.dart';
import '../core/theme.dart';

/// Immutable filter & sort configuration shared by StorefrontScreen & GlobalSearchScreen.
/// 100% driven by real backend product fields (zero hardcoded brands or dietary values).
class TazaFilterState {
  const TazaFilterState({
    this.sortBy = 'relevance',
    this.selectedBrands = const <String>{},
    this.selectedDietary = const <String>{},
    this.selectedPriceRange,
    this.inStockOnly = false,
    this.discountedOnly = false,
  });

  static const TazaFilterState empty = TazaFilterState();

  /// One of: `'relevance'`, `'price_asc'`, `'price_desc'`, `'discount_desc'`
  final String sortBy;
  final Set<String> selectedBrands;
  final Set<String> selectedDietary;

  /// One of: `'under_50'`, `'50_100'`, `'100_250'`, `'250_500'`, `'500_plus'`, or null
  final String? selectedPriceRange;
  final bool inStockOnly;
  final bool discountedOnly;

  bool get hasActiveFilters => activeFilterCount > 0 || sortBy != 'relevance';

  int get activeFilterCount {
    var count = selectedBrands.length + selectedDietary.length;
    if (selectedPriceRange != null) count++;
    if (inStockOnly) count++;
    if (discountedOnly) count++;
    return count;
  }

  TazaFilterState copyWith({
    String? sortBy,
    Set<String>? selectedBrands,
    Set<String>? selectedDietary,
    String? selectedPriceRange,
    bool clearPriceRange = false,
    bool? inStockOnly,
    bool? discountedOnly,
  }) {
    return TazaFilterState(
      sortBy: sortBy ?? this.sortBy,
      selectedBrands: selectedBrands ?? this.selectedBrands,
      selectedDietary: selectedDietary ?? this.selectedDietary,
      selectedPriceRange: clearPriceRange
          ? null
          : (selectedPriceRange ?? this.selectedPriceRange),
      inStockOnly: inStockOnly ?? this.inStockOnly,
      discountedOnly: discountedOnly ?? this.discountedOnly,
    );
  }

  List<ProductItem> apply(List<ProductItem> items) {
    final brandsLower = selectedBrands.map((b) => b.toLowerCase()).toSet();
    final dietaryLower = selectedDietary.map((d) => d.toLowerCase()).toSet();

    final filtered = items.where((item) {
      if (inStockOnly && !item.inStock) return false;
      if (discountedOnly) {
        final disc = discountPercent(item.mrpPaise, item.sellingPricePaise);
        if (disc == null || disc <= 0) return false;
      }
      if (brandsLower.isNotEmpty) {
        final b = (item.brand ?? '').trim().toLowerCase();
        if (!brandsLower.contains(b)) return false;
      }
      if (dietaryLower.isNotEmpty) {
        final d = (item.dietaryType ?? '').trim().toLowerCase();
        if (!dietaryLower.contains(d)) return false;
      }
      if (selectedPriceRange != null) {
        final p = item.sellingPricePaise;
        switch (selectedPriceRange) {
          case 'under_50':
            if (p >= 5000) return false;
          case '50_100':
            if (p < 5000 || p >= 10000) return false;
          case '100_250':
            if (p < 10000 || p >= 25000) return false;
          case '250_500':
            if (p < 25000 || p >= 50000) return false;
          case '500_plus':
            if (p < 50000) return false;
        }
      }
      return true;
    }).toList();

    switch (sortBy) {
      case 'price_asc':
        filtered.sort(
          (a, b) => a.sellingPricePaise.compareTo(b.sellingPricePaise),
        );
      case 'price_desc':
        filtered.sort(
          (a, b) => b.sellingPricePaise.compareTo(a.sellingPricePaise),
        );
      case 'discount_desc':
        filtered.sort((a, b) {
          final da = discountPercent(a.mrpPaise, a.sellingPricePaise) ?? 0;
          final db = discountPercent(b.mrpPaise, b.sellingPricePaise) ?? 0;
          return db.compareTo(da);
        });
    }
    return filtered;
  }
}

/// Image 9 Reference: Taza Filter & Sort Bottom Sheet.
/// Returns the updated [TazaFilterState] when the user taps `Apply`, or `null` if dismissed.
Future<TazaFilterState?> showTazaFilterSortSheet(
  BuildContext context, {
  required List<ProductItem> items,
  required TazaFilterState initial,
}) {
  return showModalBottomSheet<TazaFilterState>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _TazaFilterSortSheet(
      items: items,
      initial: initial,
    ),
  );
}

class _TazaFilterSortSheet extends StatefulWidget {
  const _TazaFilterSortSheet({
    required this.items,
    required this.initial,
  });

  final List<ProductItem> items;
  final TazaFilterState initial;

  @override
  State<_TazaFilterSortSheet> createState() => _TazaFilterSortSheetState();
}

class _TazaFilterSortSheetState extends State<_TazaFilterSortSheet> {
  late TazaFilterState _draft;
  late int _liveCount;
  late final List<String> _availableBrands;
  late final List<String> _availableDietary;

  static const _sortOptions = <(String, String)>[
    ('relevance', 'Relevance (Default)'),
    ('price_asc', 'Price: Low to High'),
    ('price_desc', 'Price: High to Low'),
    ('discount_desc', 'Discount: High to Low'),
  ];

  static const _priceRanges = <(String, String)>[
    ('under_50', 'Under ₹50'),
    ('50_100', '₹50 – ₹100'),
    ('100_250', '₹100 – ₹250'),
    ('250_500', '₹250 – ₹500'),
    ('500_plus', '₹500+'),
  ];

  @override
  void initState() {
    super.initState();
    _draft = widget.initial;
    _liveCount = _draft.apply(widget.items).length;

    final brandSet = <String>{};
    final dietarySet = <String>{};
    for (final item in widget.items) {
      final b = item.brand?.trim();
      if (b != null && b.isNotEmpty) brandSet.add(b);
      final d = item.dietaryType?.trim();
      if (d != null && d.isNotEmpty) dietarySet.add(d);
    }
    _availableBrands = brandSet.toList()..sort();
    _availableDietary = dietarySet.toList()..sort();
  }

  void _updateDraft(TazaFilterState next) {
    setState(() {
      _draft = next;
      _liveCount = _draft.apply(widget.items).length;
    });
  }

  void _resetAll() {
    HapticFeedback.selectionClick();
    _updateDraft(TazaFilterState.empty);
  }

  void _toggleBrand(String brand) {
    HapticFeedback.selectionClick();
    final next = Set<String>.from(_draft.selectedBrands);
    if (!next.remove(brand)) next.add(brand);
    _updateDraft(_draft.copyWith(selectedBrands: next));
  }

  void _toggleDietary(String diet) {
    HapticFeedback.selectionClick();
    final next = Set<String>.from(_draft.selectedDietary);
    if (!next.remove(diet)) next.add(diet);
    _updateDraft(_draft.copyWith(selectedDietary: next));
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final liveCount = _liveCount;
    final activeTextColor = taza.isDark ? taza.brand : taza.cocoa;

    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.of(context).size.height * 0.86,
      ),
      child: Material(
        key: const Key('taza_filter_sort_sheet'),
        color: taza.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        clipBehavior: Clip.antiAlias,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Drag Handle + Header
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 10, 14, 10),
              child: Column(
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
                        child: Text(
                          'Filter & Sort',
                          style: TazaType.sectionTitle(
                            size: 20,
                            color: taza.ink,
                          ),
                        ),
                      ),
                      TextButton(
                        key: const Key('filter_clear_all_btn'),
                        onPressed: _resetAll,
                        style: TextButton.styleFrom(
                          foregroundColor: activeTextColor,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 6,
                          ),
                        ),
                        child: Text(
                          'Clear all',
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 13.5,
                            fontWeight: FontWeight.w700,
                            color: activeTextColor,
                          ),
                        ),
                      ),
                      const SizedBox(width: 4),
                      InkWell(
                        onTap: () => Navigator.of(context).pop(),
                        borderRadius: BorderRadius.circular(99),
                        child: Container(
                          width: 34,
                          height: 34,
                          decoration: BoxDecoration(
                            color: taza.highlightTile,
                            shape: BoxShape.circle,
                          ),
                          child: Icon(
                            Icons.close_rounded,
                            size: 18,
                            color: taza.ink,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),

            Divider(height: 1, color: taza.border),

            // Scrollable Sections
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // 1. Sort by Radio Rows (Image 9)
                    Text(
                      'Sort by',
                      style: TazaType.sectionTitle(size: 15.5, color: taza.ink),
                    ),
                    const SizedBox(height: 10),
                    for (final (keyId, label) in _sortOptions) ...[
                      _SortRadioRow(
                        key: Key('filter_sort_$keyId'),
                        label: label,
                        selected: _draft.sortBy == keyId,
                        onTap: () {
                          HapticFeedback.selectionClick();
                          _updateDraft(_draft.copyWith(sortBy: keyId));
                        },
                      ),
                      const SizedBox(height: 8),
                    ],

                    // 2. Brand Multi-Select Chips (ONLY if real brands exist!)
                    if (_availableBrands.isNotEmpty) ...[
                      const SizedBox(height: 14),
                      Text(
                        'Brand',
                        style:
                            TazaType.sectionTitle(size: 15.5, color: taza.ink),
                      ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: _availableBrands.map((brand) {
                          final sel = _draft.selectedBrands.contains(brand);
                          return _FilterChipPill(
                            key: Key('filter_brand_$brand'),
                            label: brand,
                            selected: sel,
                            onTap: () => _toggleBrand(brand),
                          );
                        }).toList(),
                      ),
                    ],

                    // 3. Availability & Dietary (real flags + real item dietaryType values)
                    const SizedBox(height: 18),
                    Text(
                      'Availability & Dietary',
                      style: TazaType.sectionTitle(size: 15.5, color: taza.ink),
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        _FilterChipPill(
                          key: const Key('filter_in_stock_chip'),
                          label: 'In Stock Only',
                          selected: _draft.inStockOnly,
                          onTap: () {
                            HapticFeedback.selectionClick();
                            _updateDraft(
                              _draft.copyWith(inStockOnly: !_draft.inStockOnly),
                            );
                          },
                        ),
                        _FilterChipPill(
                          key: const Key('filter_on_discount_chip'),
                          label: 'On Discount',
                          selected: _draft.discountedOnly,
                          onTap: () {
                            HapticFeedback.selectionClick();
                            _updateDraft(
                              _draft.copyWith(
                                discountedOnly: !_draft.discountedOnly,
                              ),
                            );
                          },
                        ),
                        ..._availableDietary.map((diet) {
                          final sel = _draft.selectedDietary.contains(diet);
                          return _FilterChipPill(
                            key: Key('filter_dietary_$diet'),
                            label: diet,
                            selected: sel,
                            onTap: () => _toggleDietary(diet),
                          );
                        }),
                      ],
                    ),

                    // 4. Price Range Chips (Image 9)
                    const SizedBox(height: 18),
                    Text(
                      'Price',
                      style: TazaType.sectionTitle(size: 15.5, color: taza.ink),
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: _priceRanges.map((entry) {
                        final (rangeKey, rangeLabel) = entry;
                        final sel = _draft.selectedPriceRange == rangeKey;
                        return _FilterChipPill(
                          key: Key('filter_price_$rangeKey'),
                          label: rangeLabel,
                          selected: sel,
                          showCheck: false,
                          tabular: true,
                          onTap: () {
                            HapticFeedback.selectionClick();
                            _updateDraft(
                              sel
                                  ? _draft.copyWith(clearPriceRange: true)
                                  : _draft.copyWith(
                                      selectedPriceRange: rangeKey,
                                    ),
                            );
                          },
                        );
                      }).toList(),
                    ),
                  ],
                ),
              ),
            ),

            // Sticky Bottom Bar: Reset + Apply (N items)
            Container(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
              decoration: BoxDecoration(
                color: taza.surface,
                border: Border(top: BorderSide(color: taza.border)),
              ),
              child: SafeArea(
                top: false,
                child: Row(
                  children: [
                    SizedBox(
                      height: 50,
                      width: 112,
                      child: OutlinedButton(
                        key: const Key('filter_reset_btn'),
                        onPressed: _resetAll,
                        style: OutlinedButton.styleFrom(
                          foregroundColor: taza.ink,
                          side: BorderSide(color: taza.border),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                          ),
                        ),
                        child: const Text(
                          'Reset',
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontWeight: FontWeight.w700,
                            fontSize: 14.5,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: SizedBox(
                        height: 50,
                        child: FilledButton(
                          key: const Key('filter_apply_btn'),
                          onPressed: () => Navigator.of(context).pop(_draft),
                          style: FilledButton.styleFrom(
                            backgroundColor: taza.brand,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(14),
                            ),
                          ),
                          child: Text(
                            'Apply ($liveCount ${liveCount == 1 ? 'item' : 'items'})',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TazaType.price(
                              size: 15,
                              color: Colors.white,
                              weight: FontWeight.w800,
                            ),
                          ),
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
    );
  }
}

class _SortRadioRow extends StatelessWidget {
  const _SortRadioRow({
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
      borderRadius: BorderRadius.circular(14),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        decoration: BoxDecoration(
          color: selected ? taza.peachSoft : taza.highlightTile,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected ? taza.brand : taza.border,
            width: selected ? 1.5 : 1,
          ),
        ),
        child: Row(
          children: [
            Expanded(
              child: Text(
                label,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 14,
                  fontWeight: selected ? FontWeight.w800 : FontWeight.w500,
                  color: selected ? activeFg : taza.ink,
                ),
              ),
            ),
            const SizedBox(width: 8),
            Container(
              width: 21,
              height: 21,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(
                  color: selected ? activeFg : taza.inkMuted,
                  width: selected ? 2 : 1.5,
                ),
              ),
              alignment: Alignment.center,
              child: selected
                  ? Container(
                      width: 10,
                      height: 10,
                      decoration: BoxDecoration(
                        color: activeFg,
                        shape: BoxShape.circle,
                      ),
                    )
                  : null,
            ),
          ],
        ),
      ),
    );
  }
}

class _FilterChipPill extends StatelessWidget {
  const _FilterChipPill({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.showCheck = true,
    this.tabular = false,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final bool showCheck;
  final bool tabular;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final activeFg = taza.isDark ? taza.brand : taza.cocoa;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
        decoration: BoxDecoration(
          color: selected ? taza.peachSoft : taza.surface,
          borderRadius: BorderRadius.circular(99),
          border: Border.all(
            color: selected ? taza.brand : taza.border,
            width: selected ? 1.5 : 1,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (selected && showCheck) ...[
              Icon(Icons.check_rounded, size: 15, color: activeFg),
              const SizedBox(width: 5),
            ],
            Text(
              label,
              style: TextStyle(
                fontFamily: AppTheme.fontFamily,
                fontSize: 13,
                fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                color: selected ? activeFg : taza.ink,
                fontFeatures: tabular ? TazaType.tabular : null,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
