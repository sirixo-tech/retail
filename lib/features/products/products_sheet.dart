import 'package:flutter/material.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/pos_toast.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../widgets/pos_error_state.dart';

/// Dedicated Full-Page Products & Pricing Management Workspace (100% Backend API-Driven):
/// Matches Web Console `/products` capabilities:
///  - Header KPI chips (Total SKUs, Active, Out of Stock, Popular, Weighable)
///  - Search + Category, Brand, Stock & Weighable filters
///  - Rich Create & Edit Product modal (`PosGradientModal`) with Name, SKU, Barcode, Category, Brand, Unit,
///    Selling Price, MRP, Wholesale Price, Cost Price, GST %, HSN Code, Sold By (Unit / Weight + PLU),
///    Opening Stock, Reorder Point, Track Stock, Popular, Available, Online Visible
///  - Duplicate & Delete actions strictly RBAC-gated by `catalog.manage`!
class ProductsManagementSheet extends StatefulWidget {
  final PosApiClient api;
  final PosSession session;
  final List<PosItem> items;
  final List<PosCategory> categories;
  final List<PosBrand> brands;
  final List<PosUnit> units;
  final Future<void> Function() onCatalogUpdated;
  final bool asFullScreen;
  final VoidCallback? onBackToWorkspaces;

  const ProductsManagementSheet({
    super.key,
    required this.api,
    required this.session,
    required this.items,
    required this.categories,
    this.brands = const [],
    this.units = const [],
    required this.onCatalogUpdated,
    this.asFullScreen = true,
    this.onBackToWorkspaces,
  });

  @override
  State<ProductsManagementSheet> createState() => _ProductsManagementSheetState();
}

class _ProductsManagementSheetState extends State<ProductsManagementSheet> {
  String _search = '';
  String? _filterCategoryId;
  String _filterStatus = 'all'; // all | in_stock | out_of_stock | popular | weight

  late List<PosItem> _items;
  late List<PosCategory> _categories;
  late List<PosBrand> _brands;
  late List<PosUnit> _units;
  bool _loading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _items = List<PosItem>.from(widget.items);
    _categories = List<PosCategory>.from(widget.categories);
    _brands = List<PosBrand>.from(widget.brands);
    _units = List<PosUnit>.from(widget.units);
    if (_items.isEmpty || _brands.isEmpty || _units.isEmpty) {
      _loadFromServer();
    }
  }

  Future<void> _loadFromServer() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final boot = await widget.api.bootstrap(widget.session.storeId);
      final cats = (boot['categories'] as List? ?? const [])
          .map((e) => PosCategory.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final brands = (boot['brands'] as List? ?? const [])
          .map((e) => PosBrand.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final units = (boot['units'] as List? ?? const [])
          .map((e) => PosUnit.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final all = <PosItem>[];
      var page = 1;
      var more = true;
      while (more && page <= 500) {
        final res = await widget.api.fetchCatalogPage(widget.session.storeId, page: page, perPage: 250);
        all.addAll(res.items);
        more = res.hasMore;
        if (res.items.isEmpty) break;
        page++;
      }
      if (mounted) {
        setState(() {
          _categories = cats;
          _brands = brands;
          _units = units;
          _items = all;
          _loading = false;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = 'Failed to load catalog: $e';
        });
      }
    }
  }

  List<PosItem> get _filtered {
    final q = _search.trim().toLowerCase();
    return _items.where((i) {
      if (_filterCategoryId != null && i.categoryId != _filterCategoryId) return false;
      if (_filterStatus == 'in_stock' && i.isOutOfStock) return false;
      if (_filterStatus == 'out_of_stock' && !i.isOutOfStock) return false;
      if (_filterStatus == 'popular' && !i.isPopular) return false;
      if (_filterStatus == 'weight' && !i.isWeighable) return false;
      if (q.isEmpty) return true;
      return i.name.toLowerCase().contains(q) ||
          i.sku.toLowerCase().contains(q) ||
          (i.barcode?.toLowerCase().contains(q) ?? false) ||
          (i.plu?.toLowerCase().contains(q) ?? false);
    }).toList();
  }

  void _toast(String msg, {bool error = false}) {
    if (!mounted) return;
    PosToast.show(
      msg,
      tone: error ? PosToastTone.error : PosToastTone.success,
    );
  }

  Future<void> _openEditor({PosItem? existing}) async {
    final nameCtrl = TextEditingController(text: existing?.name ?? '');
    final skuCtrl = TextEditingController(
      text: existing?.sku ?? 'SKU-${DateTime.now().millisecondsSinceEpoch.toString().substring(7)}',
    );
    final barcodeCtrl = TextEditingController(text: existing?.barcode ?? '');
    final priceCtrl = TextEditingController(
      text: existing != null ? (existing.sellingPricePaise / 100.0).toStringAsFixed(2) : '',
    );
    final mrpCtrl = TextEditingController(
      text: existing != null ? (existing.mrpPaise / 100.0).toStringAsFixed(2) : '',
    );
    final wholesaleCtrl = TextEditingController(
      text: (existing?.wholesalePaise ?? 0) > 0 ? (existing!.wholesalePaise / 100.0).toStringAsFixed(2) : '',
    );
    final costCtrl = TextEditingController(
      text: (existing?.costPaise ?? 0) > 0 ? (existing!.costPaise / 100.0).toStringAsFixed(2) : '',
    );
    final gstCtrl = TextEditingController(
      text: existing != null ? (existing.gstBps / 100.0).toStringAsFixed(0) : '0',
    );
    final hsnCtrl = TextEditingController(text: existing?.hsnCode ?? '');
    final stockCtrl = TextEditingController(text: '0');
    final reorderCtrl = TextEditingController(
      text: existing != null ? PosFormat.qty(existing.reorderPoint) : '5',
    );
    final pluCtrl = TextEditingController(text: existing?.plu ?? '');

    var soldBy = existing?.soldBy ?? 'unit';
    var trackStock = existing?.trackStock ?? true;
    var isPopular = existing?.isPopular ?? false;
    var isAvailable = existing?.isAvailable ?? true;
    var onlineVisible = existing?.onlineVisible ?? true;
    String? catId = existing?.categoryId;
    String? brandId = existing?.brandId;
    String? unitId = existing?.unitId;
    var saving = false;
    String? err;
    bool? saved;

    try {
      saved = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModal) => PosGradientModal(
          eyebrow: 'CATALOG PRODUCT',
          title: existing == null ? 'Add Retail Product' : 'Edit ${existing.name}',
          subtitle: existing == null ? 'Synced live to Web Console, POS & Storefront' : 'SKU ${existing.sku}',
          icon: existing == null ? Icons.add_box_rounded : Icons.edit_note_rounded,
          maxWidth: 680,
          maxHeight: 740,
          body: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      flex: 2,
                      child: TextField(
                        controller: nameCtrl,
                        decoration: const InputDecoration(labelText: 'Product Name *'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: skuCtrl,
                        enabled: existing == null,
                        decoration: const InputDecoration(labelText: 'SKU *'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: priceCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        onChanged: (v) {
                          if (existing == null && mrpCtrl.text.trim().isEmpty) {
                            mrpCtrl.text = v;
                          }
                        },
                        decoration: const InputDecoration(labelText: 'Selling Price (₹) *'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: mrpCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        decoration: const InputDecoration(labelText: 'MRP (₹)'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: wholesaleCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        decoration: const InputDecoration(labelText: 'Wholesale (₹)'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: costCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        decoration: const InputDecoration(labelText: 'Cost Price (₹)'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String?>(
                        initialValue: _categories.any((c) => c.id == catId) ? catId : null,
                        isExpanded: true,
                        dropdownColor: PosTheme.surfaceOf(ctx),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Category'),
                        items: [
                          const DropdownMenuItem(value: null, child: Text('Uncategorized')),
                          ..._categories.map((c) => DropdownMenuItem(value: c.id, child: Text(c.name))),
                        ],
                        onChanged: (v) => setModal(() => catId = v),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: DropdownButtonFormField<String?>(
                        initialValue: _brands.any((b) => b.id == brandId) ? brandId : null,
                        isExpanded: true,
                        dropdownColor: PosTheme.surfaceOf(ctx),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Brand'),
                        items: [
                          const DropdownMenuItem(value: null, child: Text('No Brand')),
                          ..._brands.map((b) => DropdownMenuItem(value: b.id, child: Text(b.name))),
                        ],
                        onChanged: (v) => setModal(() => brandId = v),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: DropdownButtonFormField<String?>(
                        initialValue: _units.any((u) => u.id == unitId) ? unitId : null,
                        isExpanded: true,
                        dropdownColor: PosTheme.surfaceOf(ctx),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Unit'),
                        items: [
                          const DropdownMenuItem(value: null, child: Text('Default (pc)')),
                          ..._units.map((u) => DropdownMenuItem(value: u.id, child: Text('${u.name} (${u.shortName})'))),
                        ],
                        onChanged: (v) => setModal(() => unitId = v),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: barcodeCtrl,
                        decoration: const InputDecoration(labelText: 'Barcode / GTIN'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: gstCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        decoration: const InputDecoration(labelText: 'GST %'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: hsnCtrl,
                        decoration: const InputDecoration(labelText: 'HSN Code'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        initialValue: soldBy,
                        dropdownColor: PosTheme.surfaceOf(ctx),
                        borderRadius: BorderRadius.circular(12),
                        decoration: const InputDecoration(labelText: 'Sold By'),
                        items: const [
                          DropdownMenuItem(value: 'unit', child: Text('Unit / Piece')),
                          DropdownMenuItem(value: 'weight', child: Text('Weight (per KG — Weighing Station)')),
                        ],
                        onChanged: (v) => setModal(() => soldBy = v ?? 'unit'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    if (soldBy == 'weight')
                      Expanded(
                        child: TextField(
                          controller: pluCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Scale PLU Code (3–6 digits)', hintText: 'e.g. 999'),
                        ),
                      )
                    else
                      Expanded(
                        child: TextField(
                          controller: reorderCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Reorder Point'),
                        ),
                      ),
                    if (existing == null) ...[
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: stockCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: const InputDecoration(labelText: 'Opening Stock'),
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 12,
                  runSpacing: 4,
                  children: [
                    FilterChip(
                      label: const Text('Track Stock'),
                      selected: trackStock,
                      onSelected: (v) => setModal(() => trackStock = v),
                    ),
                    FilterChip(
                      label: const Text('Available for Sale'),
                      selected: isAvailable,
                      onSelected: (v) => setModal(() => isAvailable = v),
                    ),
                    FilterChip(
                      label: const Text('Popular / Featured'),
                      selected: isPopular,
                      onSelected: (v) => setModal(() => isPopular = v),
                    ),
                    FilterChip(
                      label: const Text('Visible on Online Store'),
                      selected: onlineVisible,
                      onSelected: (v) => setModal(() => onlineVisible = v),
                    ),
                  ],
                ),
                if (err != null) ...[
                  const SizedBox(height: 10),
                  Text(err!, style: const TextStyle(color: PosTheme.rose, fontSize: 12)),
                ],
              ],
            ),
          ),
          footer: Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              OutlinedButton(
                onPressed: saving ? null : () => Navigator.pop(ctx, false),
                child: const Text('Cancel'),
              ),
              const SizedBox(width: 10),
              ElevatedButton.icon(
                onPressed: saving
                    ? null
                    : () async {
                        final name = nameCtrl.text.trim();
                        final pricePaise = ((double.tryParse(priceCtrl.text.trim()) ?? 0) * 100).round();
                        if (name.isEmpty || pricePaise <= 0) {
                          setModal(() => err = 'Product name and a positive selling price are required.');
                          return;
                        }
                        final mrpPaise = ((double.tryParse(mrpCtrl.text.trim()) ?? 0) * 100).round();
                        final wholesalePaise = ((double.tryParse(wholesaleCtrl.text.trim()) ?? 0) * 100).round();
                        final costPaise = ((double.tryParse(costCtrl.text.trim()) ?? 0) * 100).round();
                        final gstBps = ((double.tryParse(gstCtrl.text.trim()) ?? 0) * 100).round();
                        final reorderPt = double.tryParse(reorderCtrl.text.trim()) ?? 0;

                        setModal(() {
                          saving = true;
                          err = null;
                        });
                        try {
                          if (existing == null) {
                            await widget.api.createProduct(
                              storeId: widget.session.storeId,
                              name: name,
                              sku: skuCtrl.text.trim(),
                              sellingPricePaise: pricePaise,
                              mrpPaise: mrpPaise > 0 ? mrpPaise : pricePaise,
                              costPaise: costPaise,
                              wholesalePaise: wholesalePaise,
                              gstBps: gstBps,
                              openingQty: double.tryParse(stockCtrl.text.trim()) ?? 0,
                              reorderPoint: reorderPt,
                              barcode: barcodeCtrl.text.trim(),
                              hsnCode: hsnCtrl.text.trim(),
                              categoryId: catId,
                              brandId: brandId,
                              unitId: unitId,
                              soldBy: soldBy,
                              plu: pluCtrl.text.trim(),
                              trackStock: trackStock,
                              isPopular: isPopular,
                              isAvailable: isAvailable,
                              onlineVisible: onlineVisible,
                            );
                          } else {
                            await widget.api.updateProductFull(existing.id, {
                              'store_id': widget.session.storeId,
                              'name': name,
                              'selling_price_paise': pricePaise,
                              'mrp_paise': mrpPaise > 0 ? mrpPaise : pricePaise,
                              'cost_paise': costPaise,
                              'gst_bps': gstBps,
                              'reorder_point': reorderPt,
                              'category_id': catId,
                              'brand_id': brandId,
                              'unit_id': unitId,
                              'track_stock': trackStock,
                              'is_popular': isPopular,
                              'is_available': isAvailable,
                              'online_visible': onlineVisible,
                              if (barcodeCtrl.text.trim().isNotEmpty) 'barcode': barcodeCtrl.text.trim(),
                              'details': {
                                'sold_by': soldBy,
                                if (pluCtrl.text.trim().isNotEmpty) 'plu': pluCtrl.text.trim(),
                                if (wholesalePaise > 0) 'wholesale_paise': wholesalePaise,
                                if (hsnCtrl.text.trim().isNotEmpty) 'hsn_code': hsnCtrl.text.trim(),
                                'is_popular': isPopular,
                              },
                            });
                          }
                          if (ctx.mounted) Navigator.pop(ctx, true);
                        } catch (e) {
                          if (!ctx.mounted) return;
                          setModal(() {
                            saving = false;
                            err = humanizePosError(e);
                          });
                        }
                      },
                icon: const Icon(Icons.check_rounded, size: 16),
                label: Text(saving ? 'Saving...' : (existing == null ? 'Create Product' : 'Save Changes')),
              ),
            ],
          ),
        ),
      ),
    );
    } finally {
      nameCtrl.dispose();
      skuCtrl.dispose();
      barcodeCtrl.dispose();
      priceCtrl.dispose();
      mrpCtrl.dispose();
      wholesaleCtrl.dispose();
      costCtrl.dispose();
      gstCtrl.dispose();
      hsnCtrl.dispose();
      stockCtrl.dispose();
      reorderCtrl.dispose();
      pluCtrl.dispose();
    }

    if (saved == true) {
      await _loadFromServer();
      await widget.onCatalogUpdated();
      _toast(existing == null ? 'Product created & synced.' : 'Product updated & synced.');
    }
  }

  Future<void> _duplicate(PosItem item) async {
    try {
      await widget.api.duplicateProduct(item.id);
      await _loadFromServer();
      await widget.onCatalogUpdated();
      _toast('Duplicated ${item.name}.');
    } catch (e) {
      _toast(humanizePosError(e), error: true);
    }
  }

  Future<void> _delete(PosItem item) async {
    final ok = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => PosGradientModal(
        eyebrow: 'DELETE PRODUCT',
        title: 'Delete ${item.name}?',
        subtitle: 'SKU ${item.sku} · Synced across POS & Storefront',
        icon: Icons.delete_outline_rounded,
        maxWidth: 420,
        maxHeight: 270,
        onClose: () => Navigator.pop(ctx, false),
        body: const Padding(
          padding: EdgeInsets.all(20),
          child: Text(
            'This product will be removed from this branch catalog and synced across POS & Online Storefront.',
            style: TextStyle(fontSize: 13.5, height: 1.45),
          ),
        ),
        footer: Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            const SizedBox(width: 8),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: PosTheme.rose),
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Delete Product'),
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;
    try {
      await widget.api.deleteProduct(item.id);
      await _loadFromServer();
      await widget.onCatalogUpdated();
      _toast('Deleted ${item.name}.');
    } catch (e) {
      _toast(humanizePosError(e), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final canEdit = widget.session.user.can('catalog.manage');
    final filtered = _filtered;
    final oosCount = _items.where((i) => i.isOutOfStock).length;
    final popCount = _items.where((i) => i.isPopular).length;
    final weightCount = _items.where((i) => i.isWeighable).length;

    return Scaffold(
      backgroundColor: PosTheme.canvasOf(context),
      body: SafeArea(
        child: Column(
          children: [
            // Full-Page Header matching Console PageHeader
            Container(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
              decoration: BoxDecoration(
                color: PosTheme.surfaceOf(context),
                border: Border(bottom: BorderSide(color: PosTheme.borderOf(context))),
              ),
              child: Row(
                children: [
                  OutlinedButton.icon(
                    onPressed: widget.onBackToWorkspaces ?? () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.arrow_back_rounded, size: 16),
                    label: Text(widget.onBackToWorkspaces != null ? 'Home' : 'Back to POS', style: const TextStyle(fontSize: 12.5)),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                      minimumSize: const Size(0, 34),
                      visualDensity: VisualDensity.standard,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                  ),
                  const SizedBox(width: 14),
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(gradient: PosTheme.brandGradient, borderRadius: BorderRadius.circular(12)),
                    child: const Icon(Icons.inventory_2_rounded, color: Colors.white, size: 20),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Products & Pricing', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context))),
                        Wrap(
                          spacing: 8,
                          children: [
                            _kpiChip('${_items.length} SKUs', PosTheme.accentViolet, PosTheme.accentFaintOf(context)),
                            _kpiChip('$popCount Popular', PosTheme.emerald, PosTheme.emeraldBgOf(context)),
                            _kpiChip('$weightCount Weighed', PosTheme.sky, PosTheme.skyBgOf(context)),
                            if (oosCount > 0) _kpiChip('$oosCount Out of Stock', PosTheme.rose, PosTheme.roseBgOf(context)),
                          ],
                        ),
                      ],
                    ),
                  ),
                  IconButton(tooltip: 'Refresh Catalog', onPressed: _loadFromServer, icon: const Icon(Icons.sync_rounded, size: 19)),
                  if (canEdit) ...[
                    const SizedBox(width: 6),
                    ElevatedButton.icon(
                      onPressed: () => _openEditor(),
                      icon: const Icon(Icons.add_rounded, size: 17),
                      label: const Text('Add Product'),
                    ),
                  ],
                ],
              ),
            ),

            // Filter Bar
            Container(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
              color: PosTheme.surfaceOf(context),
              child: Wrap(
                spacing: 10,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  SizedBox(
                    width: 300,
                    height: 38,
                    child: TextField(
                      onChanged: (v) => setState(() => _search = v),
                      decoration: const InputDecoration(
                        hintText: 'Search product, SKU, barcode or PLU...',
                        prefixIcon: Icon(Icons.search_rounded, size: 17),
                        isDense: true,
                      ),
                    ),
                  ),
                  SizedBox(
                    width: 180,
                    height: 38,
                    child: DropdownButtonFormField<String?>(
                      initialValue: _filterCategoryId,
                      isExpanded: true,
                      dropdownColor: PosTheme.surfaceOf(context),
                      borderRadius: BorderRadius.circular(12),
                      decoration: const InputDecoration(isDense: true, contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 8)),
                      items: [
                        const DropdownMenuItem(value: null, child: Text('All Categories', style: TextStyle(fontSize: 12.5))),
                        ..._categories.map((c) => DropdownMenuItem(value: c.id, child: Text(c.name, style: const TextStyle(fontSize: 12.5)))),
                      ],
                      onChanged: (v) => setState(() => _filterCategoryId = v),
                    ),
                  ),
                  for (final seg in const [
                    ('all', 'All'),
                    ('in_stock', 'In Stock'),
                    ('out_of_stock', 'Out of Stock'),
                    ('popular', 'Popular'),
                    ('weight', 'Weighable'),
                  ])
                    ChoiceChip(
                      label: Text(seg.$2, style: const TextStyle(fontSize: 12)),
                      selected: _filterStatus == seg.$1,
                      onSelected: (_) => setState(() => _filterStatus = seg.$1),
                    ),
                ],
              ),
            ),

            if (_error != null && _error!.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: PosErrorBanner(
                  message: _error!,
                  onRetry: _loadFromServer,
                ),
              ),

            // Product List
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : filtered.isEmpty
                      ? Center(
                          child: Text(
                            'No products match your filters.',
                            style: TextStyle(color: PosTheme.mutedInkOf(context), fontSize: 13.5),
                          ),
                        )
                      : ListView.separated(
                          padding: const EdgeInsets.all(16),
                          itemCount: filtered.length,
                          separatorBuilder: (_, _) => const SizedBox(height: 8),
                          itemBuilder: (ctx, i) {
                            final item = filtered[i];
                            final img = resolveMediaUrl(widget.session.baseUrl, item.imageUrl);
                            return Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: PosTheme.surfaceOf(ctx),
                                borderRadius: BorderRadius.circular(14),
                                border: Border.all(color: PosTheme.borderOf(ctx)),
                              ),
                              child: Row(
                                children: [
                                  ClipRRect(
                                    borderRadius: BorderRadius.circular(10),
                                    child: SizedBox(
                                      width: 44,
                                      height: 44,
                                      child: img != null
                                          ? Image.network(img, fit: BoxFit.cover, errorBuilder: (_, _, _) => _monoBox(item))
                                          : _monoBox(item),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Flexible(
                                              child: Text(
                                                item.name,
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx)),
                                              ),
                                            ),
                                            if (item.isPopular) ...[
                                              const SizedBox(width: 6),
                                              _kpiChip('Popular', PosTheme.emerald, PosTheme.emeraldBgOf(ctx)),
                                            ],
                                            if (item.isWeighable) ...[
                                              const SizedBox(width: 6),
                                              _kpiChip('PLU ${item.plu ?? '—'}', PosTheme.sky, PosTheme.skyBgOf(ctx)),
                                            ],
                                            if (item.isOutOfStock) ...[
                                              const SizedBox(width: 6),
                                              _kpiChip('Out of Stock', PosTheme.rose, PosTheme.roseBgOf(ctx)),
                                            ],
                                          ],
                                        ),
                                        const SizedBox(height: 2),
                                        Text(
                                          'SKU ${item.sku} · ${item.category ?? 'Uncategorized'} · Stock: ${PosFormat.qty(item.effectiveAvailableStock)} ${item.unitShort ?? 'pc'}${item.reserved > 0.0001 ? ' (${PosFormat.qty(item.reserved)} reserved)' : ''} · GST ${(item.gstBps / 100).toStringAsFixed(0)}%',
                                          style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(ctx)),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Column(
                                    crossAxisAlignment: CrossAxisAlignment.end,
                                    children: [
                                      Text(
                                        PosFormat.inr(item.sellingPricePaise),
                                        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: PosTheme.accentHover),
                                      ),
                                      if (item.mrpPaise > item.sellingPricePaise)
                                        Text(
                                          'MRP ${PosFormat.inr(item.mrpPaise)}',
                                          style: TextStyle(
                                            fontSize: 10.5,
                                            color: PosTheme.mutedInkOf(ctx),
                                            decoration: TextDecoration.lineThrough,
                                          ),
                                        ),
                                    ],
                                  ),
                                  if (canEdit) ...[
                                    const SizedBox(width: 10),
                                    IconButton(
                                      tooltip: 'Edit Product',
                                      onPressed: () => _openEditor(existing: item),
                                      icon: const Icon(Icons.edit_outlined, size: 18),
                                    ),
                                    IconButton(
                                      tooltip: 'Duplicate Product',
                                      onPressed: () => _duplicate(item),
                                      icon: const Icon(Icons.copy_outlined, size: 17),
                                    ),
                                    IconButton(
                                      tooltip: 'Delete Product',
                                      onPressed: () => _delete(item),
                                      icon: const Icon(Icons.delete_outline_rounded, size: 18, color: PosTheme.rose),
                                    ),
                                  ],
                                ],
                              ),
                            );
                          },
                        ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _monoBox(PosItem item) {
    return Container(
      color: PosTheme.accentFaint,
      child: Center(
        child: Text(
          item.monogram,
          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: PosTheme.accent),
        ),
      ),
    );
  }

  Widget _kpiChip(String text, Color fg, Color bg) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(999)),
      child: Text(text, style: TextStyle(fontSize: 10, fontWeight: FontWeight.w800, color: fg)),
    );
  }
}
