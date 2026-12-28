import 'package:flutter/material.dart';
import '../../../core/formatters.dart';
import '../../../core/models.dart';
import '../../../core/pos_modal.dart';
import '../../../core/pos_toast.dart';
import '../../../core/theme.dart';
import '../../../data/pos_api_client.dart';
import '../../../widgets/pos_error_state.dart';
import '../pos_inventory_models.dart';
import '../widgets/pos_inventory_widgets.dart';

/// Module 12: Suppliers Directory — Create/Edit/Delete Supplier (GSTIN,
/// bank/KYC, portal login toggle), Supplier-Product Mapping, and Record Bank Payment.
class SuppliersView extends StatefulWidget {
  final PosApiClient api;
  final PosUser user;
  final String storeId;

  const SuppliersView({
    super.key,
    required this.api,
    required this.user,
    required this.storeId,
  });

  @override
  State<SuppliersView> createState() => _SuppliersViewState();
}

class _SuppliersViewState extends State<SuppliersView> {
  final TextEditingController _searchCtrl = TextEditingController();
  bool _loading = true;
  Object? _error;
  List<Map<String, dynamic>> _suppliers = const [];
  List<Map<String, dynamic>> _catalog = const [];

  bool get _canManage => widget.user.can('purchases.manage');

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant SuppliersView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.api != widget.api) _load();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.fetchSuppliers(q: _searchCtrl.text.trim()),
        widget.api
            .fetchStoreItemsPaginated(widget.storeId, page: 1, perPage: 120)
            .catchError((_) => (
                  items: <Map<String, dynamic>>[],
                  total: 0,
                  page: 1,
                  lastPage: 1,
                  hasMore: false,
                  meta: <String, dynamic>{},
                )),
      ]);
      if (!mounted) return;
      final catRes = results[1] as ({
        List<Map<String, dynamic>> items,
        int total,
        int page,
        int lastPage,
        bool hasMore,
        Map<String, dynamic> meta,
      });
      setState(() {
        _suppliers = results[0] as List<Map<String, dynamic>>;
        _catalog = catRes.items;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _openCreateOrEditSupplierModal({Map<String, dynamic>? existing}) async {
    final isEdit = existing != null;
    final nameCtrl = TextEditingController(text: invStr(existing?['name'], fallback: ''));
    final contactCtrl = TextEditingController(text: invStr(existing?['contact_name'], fallback: ''));
    final phoneCtrl = TextEditingController(text: invStr(existing?['phone'], fallback: ''));
    final emailCtrl = TextEditingController(text: invStr(existing?['email'], fallback: ''));
    final gstinCtrl = TextEditingController(text: invStr(existing?['gstin'], fallback: ''));
    final panCtrl = TextEditingController(text: invStr(existing?['pan'], fallback: ''));
    final bankNameCtrl = TextEditingController(text: invStr(existing?['bank_name'], fallback: ''));
    final bankAccCtrl = TextEditingController(text: invStr(existing?['bank_account_number'], fallback: ''));
    final ifscCtrl = TextEditingController(text: invStr(existing?['bank_ifsc'], fallback: ''));
    final upiCtrl = TextEditingController(text: invStr(existing?['upi_id'], fallback: ''));
    final portalPwCtrl = TextEditingController();
    bool createPortalLogin = false;
    String status = invStr(existing?['status'], fallback: 'active');
    bool saving = false;
    String? err;

    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: isEdit ? 'EDIT SUPPLIER' : 'NEW SUPPLIER',
            title: isEdit ? invStr(existing['name']) : 'Add Supplier / Vendor',
            icon: Icons.handshake_rounded,
            maxWidth: 560,
            maxHeight: 680,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: nameCtrl,
                    decoration: const InputDecoration(labelText: 'Supplier Business Name *'),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: contactCtrl,
                          decoration: const InputDecoration(labelText: 'Contact Person'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: phoneCtrl,
                          decoration: const InputDecoration(labelText: 'Phone / WhatsApp'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: emailCtrl,
                          decoration: const InputDecoration(labelText: 'Email'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          isExpanded: true,
                          initialValue: ['active', 'inactive', 'suspended'].contains(status)
                              ? status
                              : 'active',
                          decoration: const InputDecoration(labelText: 'Status'),
                          items: const [
                            DropdownMenuItem(value: 'active', child: Text('Active')),
                            DropdownMenuItem(value: 'inactive', child: Text('Inactive')),
                            DropdownMenuItem(value: 'suspended', child: Text('Suspended')),
                          ],
                          onChanged: (v) => setModal(() => status = v ?? 'active'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: gstinCtrl,
                          decoration: const InputDecoration(labelText: 'GSTIN'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: panCtrl,
                          decoration: const InputDecoration(labelText: 'PAN'),
                        ),
                      ),
                    ],
                  ),
                  const Divider(height: 22),
                  const Text('BANK & PAYOUT KYC', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: bankNameCtrl,
                          decoration: const InputDecoration(labelText: 'Bank Name'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: ifscCtrl,
                          decoration: const InputDecoration(labelText: 'IFSC Code'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: bankAccCtrl,
                          decoration: const InputDecoration(labelText: 'Account Number'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: upiCtrl,
                          decoration: const InputDecoration(labelText: 'UPI ID'),
                        ),
                      ),
                    ],
                  ),
                  if (!isEdit) ...[
                    const SizedBox(height: 8),
                    SwitchListTile.adaptive(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Enable Supplier Portal Login', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                      subtitle: const Text('Allow supplier to view POs & update dispatch status online', style: TextStyle(fontSize: 11)),
                      value: createPortalLogin,
                      onChanged: (v) => setModal(() => createPortalLogin = v),
                    ),
                    if (createPortalLogin)
                      TextField(
                        controller: portalPwCtrl,
                        obscureText: true,
                        decoration: const InputDecoration(labelText: 'Portal Password (min 6 chars) *'),
                      ),
                  ],
                  if (err != null) ...[
                    const SizedBox(height: 10),
                    PosErrorBanner(message: err!),
                  ],
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(onPressed: saving ? null : () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: saving
                      ? null
                      : () async {
                          if (nameCtrl.text.trim().isEmpty) {
                            setModal(() => err = 'Supplier name is required.');
                            return;
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            final payload = <String, dynamic>{
                              'name': nameCtrl.text.trim(),
                              'status': status,
                              if (contactCtrl.text.trim().isNotEmpty) 'contact_name': contactCtrl.text.trim(),
                              if (phoneCtrl.text.trim().isNotEmpty) 'phone': phoneCtrl.text.trim(),
                              if (emailCtrl.text.trim().isNotEmpty) 'email': emailCtrl.text.trim(),
                              if (gstinCtrl.text.trim().isNotEmpty) 'gstin': gstinCtrl.text.trim(),
                              if (panCtrl.text.trim().isNotEmpty) 'pan': panCtrl.text.trim(),
                              if (bankNameCtrl.text.trim().isNotEmpty) 'bank_name': bankNameCtrl.text.trim(),
                              if (bankAccCtrl.text.trim().isNotEmpty) 'bank_account_number': bankAccCtrl.text.trim(),
                              if (ifscCtrl.text.trim().isNotEmpty) 'bank_ifsc': ifscCtrl.text.trim(),
                              if (upiCtrl.text.trim().isNotEmpty) 'upi_id': upiCtrl.text.trim(),
                              if (!isEdit && createPortalLogin) ...{
                                'create_portal_login': true,
                                'login_password': portalPwCtrl.text,
                                'login_password_confirmation': portalPwCtrl.text,
                              },
                            };
                            if (isEdit) {
                              await widget.api.updateSupplier(invStr(existing['id'], fallback: ''), payload);
                            } else {
                              await widget.api.createSupplier(payload);
                            }
                            if (ctx.mounted) Navigator.of(ctx).pop(true);
                          } catch (e) {
                            if (ctx.mounted) {
                              setModal(() {
                                saving = false;
                                err = humanizePosError(e);
                              });
                            }
                          }
                        },
                  child: Text(saving ? 'Saving...' : (isEdit ? 'Save Supplier' : 'Create Supplier')),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success(isEdit ? 'Supplier updated.' : 'Supplier created.');
        _load();
      }
    } finally {
      nameCtrl.dispose();
      contactCtrl.dispose();
      phoneCtrl.dispose();
      emailCtrl.dispose();
      gstinCtrl.dispose();
      panCtrl.dispose();
      bankNameCtrl.dispose();
      bankAccCtrl.dispose();
      ifscCtrl.dispose();
      upiCtrl.dispose();
      portalPwCtrl.dispose();
    }
  }

  Future<void> _openSupplierProductsModal(Map<String, dynamic> sup) async {
    final supId = invStr(sup['id'], fallback: '');
    List<Map<String, dynamic>> mapped = const [];
    bool loading = true;
    String selectedItemId = _catalog.isNotEmpty ? invStr(_catalog.first['id'], fallback: '') : '';
    final priceCtrl = TextEditingController();
    final moqCtrl = TextEditingController(text: '1');
    final leadCtrl = TextEditingController(text: '2');
    bool preferred = true;
    bool saving = false;
    String? err;

    Future<void> loadProducts(StateSetter setModal) async {
      setModal(() => loading = true);
      try {
        final rows = await widget.api.fetchSupplierProducts(supId);
        setModal(() {
          mapped = rows;
          loading = false;
        });
      } catch (_) {
        setModal(() => loading = false);
      }
    }

    try {
      await PosModal.show<void>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) {
            if (loading && mapped.isEmpty) {
              Future.microtask(() => loadProducts(setModal));
            }
            return PosGradientModal(
              eyebrow: 'SUPPLIER PRODUCT CATALOG',
              title: invStr(sup['name']),
              subtitle: 'Map SKUs, negotiated cost prices, MOQ & preferred vendor status',
              icon: Icons.link_rounded,
              maxWidth: 560,
              maxHeight: 620,
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (loading)
                      const Center(child: Padding(padding: EdgeInsets.all(16), child: CircularProgressIndicator()))
                    else if (mapped.isEmpty)
                      const PosEmptyState(
                        compact: true,
                        icon: Icons.inventory_2_outlined,
                        title: 'No SKUs mapped yet',
                        subtitle: 'Link items below so reorder suggestions auto-pick this supplier.',
                      )
                    else
                      ...mapped.map((p) => ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(invStr(p['item_name'], fallback: invStr(p['sku'])), style: const TextStyle(fontWeight: FontWeight.w700)),
                            subtitle: Text(
                              'SKU ${invStr(p['sku'])} · Cost ${PosFormat.inr(invInt(p['purchase_price_paise']))} · MOQ ${invInt(p['moq'])}',
                            ),
                            trailing: _canManage
                                ? IconButton(
                                    onPressed: () async {
                                      try {
                                        await widget.api.removeSupplierProduct(
                                          supId,
                                          invStr(p['id'], fallback: ''),
                                        );
                                        await loadProducts(setModal);
                                      } catch (e) {
                                        PosToast.error(humanizePosError(e));
                                      }
                                    },
                                    icon: const Icon(Icons.delete_outline_rounded, size: 17, color: PosTheme.rose),
                                  )
                                : null,
                          )),
                    if (_canManage) ...[
                      const Divider(height: 22),
                      DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue: selectedItemId.isEmpty ? null : selectedItemId,
                        decoration: const InputDecoration(isDense: true, labelText: 'Select Product *'),
                        items: _catalog
                            .map((c) => DropdownMenuItem<String>(
                                  value: invStr(c['id'], fallback: ''),
                                  child: Text('${invStr(c['name'])} (${invStr(c['sku'])})', overflow: TextOverflow.ellipsis),
                                ))
                            .toList(),
                        onChanged: (v) => setModal(() => selectedItemId = v ?? ''),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: priceCtrl,
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              decoration: const InputDecoration(isDense: true, labelText: 'Purchase Cost (₹)'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 80,
                            child: TextField(
                              controller: moqCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(isDense: true, labelText: 'MOQ'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 90,
                            child: TextField(
                              controller: leadCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(isDense: true, labelText: 'Lead Days'),
                            ),
                          ),
                        ],
                      ),
                      CheckboxListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Mark as Preferred Supplier for this SKU', style: TextStyle(fontSize: 12.5)),
                        value: preferred,
                        onChanged: (v) => setModal(() => preferred = v ?? false),
                      ),
                      if (err != null) PosErrorBanner(message: err!),
                      const SizedBox(height: 6),
                      Align(
                        alignment: Alignment.centerRight,
                        child: ElevatedButton.icon(
                          onPressed: saving || selectedItemId.isEmpty
                              ? null
                              : () async {
                                  setModal(() {
                                    saving = true;
                                    err = null;
                                  });
                                  try {
                                    await widget.api.addSupplierProduct(supId, {
                                      'store_item_id': selectedItemId,
                                      if (priceCtrl.text.trim().isNotEmpty)
                                        'purchase_price_paise': invPaiseFromRupees(priceCtrl.text),
                                      'moq': int.tryParse(moqCtrl.text.trim()) ?? 1,
                                      'lead_time_days': int.tryParse(leadCtrl.text.trim()) ?? 0,
                                      'is_preferred': preferred,
                                    });
                                    priceCtrl.clear();
                                    setModal(() => saving = false);
                                    PosToast.success('Mapped product to supplier.');
                                    await loadProducts(setModal);
                                  } catch (e) {
                                    setModal(() {
                                      saving = false;
                                      err = humanizePosError(e);
                                    });
                                  }
                                },
                          icon: const Icon(Icons.add_rounded, size: 15),
                          label: Text(saving ? 'Saving...' : 'Map Product'),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              footer: Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  ElevatedButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
                ],
              ),
            );
          },
        ),
      );
    } finally {
      priceCtrl.dispose();
      moqCtrl.dispose();
      leadCtrl.dispose();
    }
  }

  Future<void> _openSupplierPaymentModal(Map<String, dynamic> sup) async {
    final amtCtrl = TextEditingController();
    final utrCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    String mode = 'bank_transfer';
    bool saving = false;
    String? err;
    try {
      final done = await PosModal.show<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'RECORD SUPPLIER PAYOUT',
            title: invStr(sup['name']),
            subtitle: 'Payable balance: ${PosFormat.inr(invInt(sup['payable_paise'] ?? sup['due_paise']))}',
            icon: Icons.account_balance_outlined,
            maxWidth: 440,
            maxHeight: 450,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: Column(
                children: [
                  TextField(
                    controller: amtCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: 'Amount (₹) *', prefixText: '₹ '),
                  ),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    isExpanded: true,
                    initialValue: mode,
                    decoration: const InputDecoration(labelText: 'Payout Mode *'),
                    items: const [
                      DropdownMenuItem(value: 'bank_transfer', child: Text('Bank Transfer')),
                      DropdownMenuItem(value: 'neft', child: Text('NEFT')),
                      DropdownMenuItem(value: 'rtgs', child: Text('RTGS')),
                      DropdownMenuItem(value: 'imps', child: Text('IMPS')),
                      DropdownMenuItem(value: 'upi', child: Text('UPI')),
                      DropdownMenuItem(value: 'cheque', child: Text('Cheque')),
                      DropdownMenuItem(value: 'cash', child: Text('Cash')),
                    ],
                    onChanged: (v) => setModal(() => mode = v ?? 'bank_transfer'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: utrCtrl,
                    decoration: const InputDecoration(labelText: 'UTR / Bank Reference'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: notesCtrl,
                    decoration: const InputDecoration(labelText: 'Notes'),
                  ),
                  if (err != null) ...[
                    const SizedBox(height: 10),
                    PosErrorBanner(message: err!),
                  ],
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(onPressed: saving ? null : () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: saving
                      ? null
                      : () async {
                          final paise = invPaiseFromRupees(amtCtrl.text);
                          if (paise <= 0) {
                            setModal(() => err = 'Enter a valid payout amount.');
                            return;
                          }
                          setModal(() => saving = true);
                          try {
                            await widget.api.recordSupplierPayment(
                              invStr(sup['id'], fallback: ''),
                              {
                                'amount_paise': paise,
                                'payment_mode': mode,
                                if (utrCtrl.text.trim().isNotEmpty) 'utr_reference': utrCtrl.text.trim(),
                                if (notesCtrl.text.trim().isNotEmpty) 'notes': notesCtrl.text.trim(),
                              },
                            );
                            if (ctx.mounted) Navigator.of(ctx).pop(true);
                          } catch (e) {
                            if (ctx.mounted) {
                              setModal(() {
                                saving = false;
                                err = humanizePosError(e);
                              });
                            }
                          }
                        },
                  child: Text(saving ? 'Recording...' : 'Record Payout'),
                ),
              ],
            ),
          ),
        ),
      );
      if (done == true) {
        PosToast.success('Supplier payout recorded.');
        _load();
      }
    } finally {
      amtCtrl.dispose();
      utrCtrl.dispose();
      notesCtrl.dispose();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _suppliers.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    return RefreshIndicator(
      onRefresh: _load,
      child: SingleChildScrollView(
        key: const ValueKey('inv-suppliers-view'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InvModuleHeader(
              eyebrow: 'PROCUREMENT & SUPPLIERS / VENDOR DIRECTORY',
              title: 'Suppliers Directory',
              subtitle: 'Manage GSTIN/bank KYC, supplier portal access, mapped products & payouts',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canManage)
                  ElevatedButton.icon(
                    key: const ValueKey('supplier-create-btn'),
                    onPressed: () => _openCreateOrEditSupplierModal(),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Add Supplier', style: TextStyle(fontSize: 12.5)),
                  ),
              ],
              bottomStrip: SizedBox(
                width: 280,
                child: TextField(
                  controller: _searchCtrl,
                  onSubmitted: (_) => _load(),
                  decoration: const InputDecoration(
                    hintText: 'Search supplier name, code, GSTIN...',
                    isDense: true,
                    prefixIcon: Icon(Icons.search_rounded, size: 16),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 14),
            if (_loading && _suppliers.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_suppliers.isEmpty)
              const PosEmptyState(
                icon: Icons.handshake_outlined,
                title: 'No suppliers added yet',
                subtitle: 'Add vendors with GSTIN and bank details to issue Purchase Orders.',
              )
            else
              Column(
                children: _suppliers.map((s) {
                  final id = invStr(s['id'], fallback: '');
                  final hasPortal = s['has_login'] == true || s['user_id'] != null;
                  return Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: PosTheme.surfaceOf(context),
                      borderRadius: BorderRadius.circular(15),
                      border: Border.all(color: PosTheme.borderOf(context)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Flexible(
                                        child: Text(
                                          invStr(s['name']),
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      InvStatusPill(label: invStr(s['status'], fallback: 'active')),
                                      if (hasPortal) ...[
                                        const SizedBox(width: 6),
                                        const InvStatusPill(label: 'Portal', color: PosTheme.sky),
                                      ],
                                    ],
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    '${invStr(s['supplier_code'], fallback: 'SUP')} · ${invStr(s['phone'], fallback: invStr(s['email']))} · GSTIN: ${invStr(s['gstin'])}',
                                    style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            OutlinedButton.icon(
                              onPressed: () => _openSupplierProductsModal(s),
                              icon: const Icon(Icons.link_rounded, size: 14),
                              label: const Text('Products', style: TextStyle(fontSize: 12)),
                            ),
                            if (_canManage) ...[
                              OutlinedButton.icon(
                                onPressed: () => _openSupplierPaymentModal(s),
                                icon: const Icon(Icons.payments_outlined, size: 14),
                                label: const Text('Record Payout', style: TextStyle(fontSize: 12)),
                              ),
                              OutlinedButton(
                                onPressed: () => _openCreateOrEditSupplierModal(existing: s),
                                child: const Text('Edit', style: TextStyle(fontSize: 12)),
                              ),
                              IconButton(
                                tooltip: 'Delete supplier',
                                onPressed: () async {
                                  try {
                                    await widget.api.deleteSupplier(id);
                                    PosToast.warning('Supplier removed.');
                                    _load();
                                  } catch (e) {
                                    PosToast.error(humanizePosError(e));
                                  }
                                },
                                icon: const Icon(Icons.delete_outline_rounded, size: 18, color: PosTheme.rose),
                              ),
                            ],
                          ],
                        ),
                      ],
                    ),
                  );
                }).toList(),
              ),
          ],
        ),
      ),
    );
  }
}
