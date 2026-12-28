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

/// Module 12: Suppliers Directory — Strict 1:1 Web Console parity.
/// Active/Inactive switch (no suspended option), portal login with Confirm
/// Password + edit password reset, Notes / Payment Terms / Lead Time / KYC &
/// Bank (without Bank Name), Supplier-Product Mapping, Record Bank Payout
/// (Paid From Account, Allocate to PO, mandatory UTR for NEFT/RTGS/IMPS/UPI),
/// and Delete confirmation modal.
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
  String _statusFilter = 'all'; // all | active | inactive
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
        widget.api.fetchSuppliers(),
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

  Future<void> _openCreateOrEditSupplierModal({
    Map<String, dynamic>? existing,
  }) async {
    final isEdit = existing != null;
    final nameCtrl =
        TextEditingController(text: invStr(existing?['name'], fallback: ''));
    final contactCtrl = TextEditingController(
      text: invStr(existing?['contact_name'], fallback: ''),
    );
    final phoneCtrl =
        TextEditingController(text: invStr(existing?['phone'], fallback: ''));
    final emailCtrl =
        TextEditingController(text: invStr(existing?['email'], fallback: ''));
    final notesCtrl = TextEditingController(
      text: invStr(existing?['notes'] ?? existing?['moq_note'], fallback: ''),
    );
    final gstinCtrl =
        TextEditingController(text: invStr(existing?['gstin'], fallback: ''));
    final panCtrl =
        TextEditingController(text: invStr(existing?['pan'], fallback: ''));
    final paymentTermsCtrl = TextEditingController(
      text: invStr(existing?['payment_terms'], fallback: 'Net 15'),
    );
    final leadTimeCtrl = TextEditingController(
      text: existing?['lead_time_days'] != null
          ? '${existing!['lead_time_days']}'
          : '',
    );
    final bankAccCtrl = TextEditingController(
      text: invStr(existing?['bank_account_number'], fallback: ''),
    );
    final ifscCtrl = TextEditingController(
      text: invStr(existing?['bank_ifsc'], fallback: ''),
    );
    final upiCtrl =
        TextEditingController(text: invStr(existing?['upi_id'], fallback: ''));
    final portalPwCtrl = TextEditingController();
    final confirmPwCtrl = TextEditingController();

    bool isActive =
        invStr(existing?['status'], fallback: 'active').toLowerCase() !=
            'inactive';
    bool createPortalLogin = !isEdit; // Web Console default ON for new suppliers
    bool showPass = false;
    bool showAdvanced = isEdit;
    bool saving = false;
    String? err;

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [
          nameCtrl,
          contactCtrl,
          phoneCtrl,
          emailCtrl,
          notesCtrl,
          gstinCtrl,
          panCtrl,
          paymentTermsCtrl,
          leadTimeCtrl,
          bankAccCtrl,
          ifscCtrl,
          upiCtrl,
          portalPwCtrl,
          confirmPwCtrl,
        ],
        child: StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: isEdit ? 'EDIT SUPPLIER' : 'ADD SUPPLIER',
            title: isEdit
                ? 'Edit supplier: ${invStr(existing['name'])}'
                : 'Add supplier',
            subtitle:
                'Add a retail vendor and provision their Supplier Portal login in one step',
            icon: Icons.handshake_rounded,
            maxWidth: 560,
            maxHeight: 700,
            onClose: saving ? null : () => Navigator.of(ctx).pop(false),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(18),
              child: LayoutBuilder(
                builder: (ctx, box) {
                  final narrow = box.maxWidth < 440;

                  Widget pair(Widget a, Widget b) {
                    if (narrow) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [a, const SizedBox(height: 10), b],
                      );
                    }
                    return Row(
                      children: [
                        Expanded(child: a),
                        const SizedBox(width: 10),
                        Expanded(child: b),
                      ],
                    );
                  }

                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      TextField(
                        controller: nameCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Supplier name *',
                          hintText: 'e.g. Metro Wholesale Distributors',
                        ),
                      ),
                      const SizedBox(height: 10),
                      Container(
                        decoration: BoxDecoration(
                          color: PosTheme.mutedSurfaceOf(ctx),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: PosTheme.borderOf(ctx)),
                        ),
                        child: SwitchListTile.adaptive(
                          key: const ValueKey('supplier-active-switch'),
                          title: const Text(
                            'Active',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          subtitle: const Text(
                            'Inactive suppliers are hidden when creating purchase orders.',
                            style: TextStyle(fontSize: 11),
                          ),
                          value: isActive,
                          onChanged: (v) => setModal(() => isActive = v),
                        ),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: contactCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Contact person',
                          hintText: 'Account manager or sales contact',
                        ),
                      ),
                      const SizedBox(height: 10),
                      pair(
                        TextField(
                          controller: phoneCtrl,
                          keyboardType: TextInputType.phone,
                          decoration: const InputDecoration(
                            labelText: 'Phone',
                            hintText: '9876543210',
                          ),
                        ),
                        TextField(
                          controller: emailCtrl,
                          keyboardType: TextInputType.emailAddress,
                          decoration: const InputDecoration(
                            labelText: 'Email',
                            hintText: 'orders@vendor.com',
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: PosTheme.accent.withValues(alpha: 0.06),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: PosTheme.accent.withValues(alpha: 0.22),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (!isEdit)
                              SwitchListTile.adaptive(
                                contentPadding: EdgeInsets.zero,
                                title: const Text(
                                  'Create Supplier Portal Login',
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                subtitle: const Text(
                                  'Supplier signs in at /login with Phone or Email + Password',
                                  style: TextStyle(fontSize: 11),
                                ),
                                value: createPortalLogin,
                                onChanged: (v) =>
                                    setModal(() => createPortalLogin = v),
                              )
                            else ...[
                              const Text(
                                'Reset Supplier Portal Password',
                                style: TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                'Leave blank to keep existing portal credentials.',
                                style: TextStyle(
                                  fontSize: 11,
                                  color: PosTheme.mutedInkOf(ctx),
                                ),
                              ),
                              const SizedBox(height: 8),
                            ],
                            if (createPortalLogin || isEdit)
                              pair(
                                TextField(
                                  controller: portalPwCtrl,
                                  obscureText: !showPass,
                                  decoration: InputDecoration(
                                    labelText: isEdit
                                        ? 'New password (optional)'
                                        : 'Password *',
                                    hintText: isEdit
                                        ? 'Leave blank to keep'
                                        : 'Min 6 characters',
                                    suffixIcon: IconButton(
                                      tooltip: showPass
                                          ? 'Hide password'
                                          : 'Show password',
                                      onPressed: () =>
                                          setModal(() => showPass = !showPass),
                                      icon: Icon(
                                        showPass
                                            ? Icons.visibility_off_outlined
                                            : Icons.visibility_outlined,
                                        size: 18,
                                      ),
                                    ),
                                  ),
                                ),
                                TextField(
                                  controller: confirmPwCtrl,
                                  obscureText: !showPass,
                                  decoration: InputDecoration(
                                    labelText: isEdit
                                        ? 'Confirm new password'
                                        : 'Confirm password *',
                                    hintText: 'Re-enter password',
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: notesCtrl,
                        maxLines: 2,
                        decoration: const InputDecoration(
                          labelText: 'Notes',
                          hintText:
                              'Payment terms, delivery days, minimum order...',
                        ),
                      ),
                      const SizedBox(height: 12),
                      Container(
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: PosTheme.borderOf(ctx)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            InkWell(
                              borderRadius: BorderRadius.circular(12),
                              onTap: () =>
                                  setModal(() => showAdvanced = !showAdvanced),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 14,
                                  vertical: 11,
                                ),
                                child: Row(
                                  children: [
                                    const Expanded(
                                      child: Text(
                                        'Tax, KYC & Bank Details (Optional)',
                                        style: TextStyle(
                                          fontSize: 12.5,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                    Icon(
                                      showAdvanced
                                          ? Icons.keyboard_arrow_up_rounded
                                          : Icons.keyboard_arrow_down_rounded,
                                      size: 18,
                                    ),
                                  ],
                                ),
                              ),
                            ),
                            if (showAdvanced)
                              Padding(
                                padding: const EdgeInsets.fromLTRB(
                                  12,
                                  0,
                                  12,
                                  12,
                                ),
                                child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    const Divider(height: 12),
                                    pair(
                                      TextField(
                                        controller: gstinCtrl,
                                        decoration: const InputDecoration(
                                          isDense: true,
                                          labelText: 'GSTIN',
                                          hintText: '29ABCDE1234F1Z5',
                                        ),
                                      ),
                                      TextField(
                                        controller: panCtrl,
                                        decoration: const InputDecoration(
                                          isDense: true,
                                          labelText: 'PAN',
                                          hintText: 'ABCDE1234F',
                                        ),
                                      ),
                                    ),
                                    const SizedBox(height: 10),
                                    pair(
                                      TextField(
                                        controller: paymentTermsCtrl,
                                        decoration: const InputDecoration(
                                          isDense: true,
                                          labelText: 'Payment Terms',
                                          hintText: 'Net 15 / Immediate',
                                        ),
                                      ),
                                      TextField(
                                        controller: leadTimeCtrl,
                                        keyboardType: TextInputType.number,
                                        decoration: const InputDecoration(
                                          isDense: true,
                                          labelText: 'Lead Time (Days)',
                                          hintText: '3',
                                        ),
                                      ),
                                    ),
                                    const SizedBox(height: 10),
                                    TextField(
                                      controller: bankAccCtrl,
                                      decoration: const InputDecoration(
                                        isDense: true,
                                        labelText: 'Bank Account #',
                                        hintText: 'Account number',
                                      ),
                                    ),
                                    const SizedBox(height: 10),
                                    pair(
                                      TextField(
                                        controller: ifscCtrl,
                                        decoration: const InputDecoration(
                                          isDense: true,
                                          labelText: 'IFSC Code',
                                          hintText: 'HDFC0001234',
                                        ),
                                      ),
                                      TextField(
                                        controller: upiCtrl,
                                        decoration: const InputDecoration(
                                          isDense: true,
                                          labelText: 'UPI ID',
                                          hintText: 'vendor@upi',
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                          ],
                        ),
                      ),
                      if (err != null) ...[
                        const SizedBox(height: 10),
                        PosErrorBanner(message: err!),
                      ],
                    ],
                  );
                },
              ),
            ),
            footer: Wrap(
              spacing: 8,
              runSpacing: 8,
              alignment: WrapAlignment.end,
              children: [
                TextButton(
                  style: invTextButtonStyle(),
                  onPressed: saving ? null : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancel'),
                ),
                ElevatedButton(
                  style: invPrimaryButtonStyle(),
                  onPressed: saving
                      ? null
                      : () async {
                          final trimmedName = nameCtrl.text.trim();
                          if (trimmedName.isEmpty) {
                            setModal(() => err = 'Supplier name is required.');
                            return;
                          }
                          final pw = portalPwCtrl.text;
                          final confirmPw = confirmPwCtrl.text;
                          final wantsPassword = (!isEdit && createPortalLogin) ||
                              (isEdit && pw.trim().isNotEmpty);
                          if (wantsPassword) {
                            if (phoneCtrl.text.trim().isEmpty &&
                                emailCtrl.text.trim().isEmpty) {
                              setModal(
                                () => err =
                                    'Enter a phone number or email address (at least one) for Supplier Portal login.',
                              );
                              return;
                            }
                            if (pw.length < 6) {
                              setModal(
                                () => err =
                                    'Portal password must be at least 6 characters.',
                              );
                              return;
                            }
                            if (pw != confirmPw) {
                              setModal(
                                () => err = 'Confirm password does not match.',
                              );
                              return;
                            }
                          }
                          setModal(() {
                            saving = true;
                            err = null;
                          });
                          try {
                            final noteVal = notesCtrl.text.trim();
                            final leadDays =
                                int.tryParse(leadTimeCtrl.text.trim());
                            final payload = <String, dynamic>{
                              'name': trimmedName,
                              'status': isActive ? 'active' : 'inactive',
                              'contact_name': contactCtrl.text.trim().isEmpty
                                  ? null
                                  : contactCtrl.text.trim(),
                              'phone': phoneCtrl.text.trim().isEmpty
                                  ? null
                                  : phoneCtrl.text.trim(),
                              'email': emailCtrl.text.trim().isEmpty
                                  ? null
                                  : emailCtrl.text.trim(),
                              'notes': noteVal.isEmpty ? null : noteVal,
                              'moq_note': noteVal.isEmpty ? null : noteVal,
                            };
                            if (showAdvanced || isEdit) {
                              if (gstinCtrl.text.trim().isNotEmpty || isEdit) {
                                payload['gstin'] = gstinCtrl.text.trim().isEmpty
                                    ? null
                                    : gstinCtrl.text.trim().toUpperCase();
                              }
                              if (panCtrl.text.trim().isNotEmpty || isEdit) {
                                payload['pan'] = panCtrl.text.trim().isEmpty
                                    ? null
                                    : panCtrl.text.trim().toUpperCase();
                              }
                              if (paymentTermsCtrl.text.trim().isNotEmpty) {
                                payload['payment_terms'] =
                                    paymentTermsCtrl.text.trim();
                              }
                              if (leadDays != null && leadDays >= 0) {
                                payload['lead_time_days'] = leadDays;
                              }
                              if (bankAccCtrl.text.trim().isNotEmpty ||
                                  isEdit) {
                                payload['bank_account_number'] =
                                    bankAccCtrl.text.trim().isEmpty
                                        ? null
                                        : bankAccCtrl.text.trim();
                              }
                              if (ifscCtrl.text.trim().isNotEmpty || isEdit) {
                                payload['bank_ifsc'] =
                                    ifscCtrl.text.trim().isEmpty
                                        ? null
                                        : ifscCtrl.text.trim().toUpperCase();
                              }
                              if (upiCtrl.text.trim().isNotEmpty || isEdit) {
                                payload['upi_id'] = upiCtrl.text.trim().isEmpty
                                    ? null
                                    : upiCtrl.text.trim();
                              }
                            }
                            if (!isEdit) {
                              payload['create_portal_login'] =
                                  createPortalLogin;
                              if (createPortalLogin) {
                                if (emailCtrl.text.trim().isNotEmpty) {
                                  payload['login_email'] =
                                      emailCtrl.text.trim();
                                }
                                payload['login_password'] = pw;
                                payload['login_password_confirmation'] =
                                    confirmPw;
                              }
                            } else if (pw.trim().isNotEmpty) {
                              if (emailCtrl.text.trim().isNotEmpty) {
                                payload['login_email'] = emailCtrl.text.trim();
                              }
                              payload['login_password'] = pw;
                              payload['login_password_confirmation'] =
                                  confirmPw;
                            }

                            if (isEdit) {
                              await widget.api.updateSupplier(
                                invStr(existing['id'], fallback: ''),
                                payload,
                              );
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
                  child: Text(
                    saving
                        ? 'Saving...'
                        : (isEdit ? 'Save Supplier' : 'Create Supplier'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (done == true) {
      PosToast.success(isEdit ? 'Supplier updated.' : 'Supplier created.');
      _load();
    }
  }

  Future<void> _openSupplierProductsModal(Map<String, dynamic> sup) async {
    final supId = invStr(sup['id'], fallback: '');
    List<Map<String, dynamic>> mapped = const [];
    bool loading = true;
    String selectedItemId =
        _catalog.isNotEmpty ? invStr(_catalog.first['id'], fallback: '') : '';
    final priceCtrl = TextEditingController();
    final moqCtrl = TextEditingController(text: '1');
    final leadCtrl = TextEditingController(text: '3');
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

    await PosModal.show<void>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [priceCtrl, moqCtrl, leadCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) {
            if (loading && mapped.isEmpty) {
              Future.microtask(() => loadProducts(setModal));
            }
            return PosGradientModal(
              eyebrow: 'SUPPLIER PRODUCT CATALOG',
              title: invStr(sup['name']),
              subtitle:
                  'Map SKUs, negotiated cost prices, MOQ & preferred vendor status',
              icon: Icons.link_rounded,
              maxWidth: 560,
              maxHeight: 620,
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (loading)
                      const Center(
                        child: Padding(
                          padding: EdgeInsets.all(16),
                          child: CircularProgressIndicator(),
                        ),
                      )
                    else if (mapped.isEmpty)
                      const PosEmptyState(
                        compact: true,
                        icon: Icons.inventory_2_outlined,
                        title: 'No SKUs mapped yet',
                        subtitle:
                            'Link items below so reorder suggestions auto-pick this supplier.',
                      )
                    else
                      ...mapped.map((p) => ListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: Text(
                              invStr(p['item_name'], fallback: invStr(p['sku'])),
                              style:
                                  const TextStyle(fontWeight: FontWeight.w700),
                            ),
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
                                    icon: const Icon(
                                      Icons.delete_outline_rounded,
                                      size: 17,
                                      color: PosTheme.rose,
                                    ),
                                  )
                                : null,
                          )),
                    if (_canManage) ...[
                      const Divider(height: 22),
                      DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue:
                            selectedItemId.isEmpty ? null : selectedItemId,
                        decoration: const InputDecoration(
                          isDense: true,
                          labelText: 'Select Product *',
                        ),
                        items: _catalog
                            .map((c) => DropdownMenuItem<String>(
                                  value: invStr(c['id'], fallback: ''),
                                  child: Text(
                                    '${invStr(c['name'])} (${invStr(c['sku'])})',
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ))
                            .toList(),
                        onChanged: (v) =>
                            setModal(() => selectedItemId = v ?? ''),
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: priceCtrl,
                              keyboardType:
                                  const TextInputType.numberWithOptions(
                                decimal: true,
                              ),
                              decoration: const InputDecoration(
                                isDense: true,
                                labelText: 'Purchase Cost (₹)',
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 76,
                            child: TextField(
                              controller: moqCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(
                                isDense: true,
                                labelText: 'MOQ',
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 86,
                            child: TextField(
                              controller: leadCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(
                                isDense: true,
                                labelText: 'Lead Days',
                              ),
                            ),
                          ),
                        ],
                      ),
                      CheckboxListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: const Text(
                          'Mark as Preferred Supplier for this SKU',
                          style: TextStyle(fontSize: 12.5),
                        ),
                        value: preferred,
                        onChanged: (v) =>
                            setModal(() => preferred = v ?? false),
                      ),
                      if (err != null) PosErrorBanner(message: err!),
                      const SizedBox(height: 6),
                      Align(
                        alignment: Alignment.centerRight,
                        child: ElevatedButton.icon(
                          style: invPrimaryButtonStyle(),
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
                                        'purchase_price_paise':
                                            invPaiseFromRupees(priceCtrl.text),
                                      'moq': int.tryParse(moqCtrl.text.trim()) ??
                                          1,
                                      'lead_time_days':
                                          int.tryParse(leadCtrl.text.trim()) ??
                                              0,
                                      'is_preferred': preferred,
                                    });
                                    priceCtrl.clear();
                                    setModal(() => saving = false);
                                    PosToast.success(
                                      'Mapped product to supplier.',
                                    );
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
                  ElevatedButton(
                    style: invPrimaryButtonStyle(),
                    onPressed: () => Navigator.of(ctx).pop(),
                    child: const Text('Close'),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  Future<void> _openSupplierPaymentModal(Map<String, dynamic> sup) async {
    final supId = invStr(sup['id'], fallback: '');
    final duePaise = invInt(sup['payable_paise'] ?? sup['due_paise']);
    final amtCtrl = TextEditingController(
      text: duePaise > 0 ? invRupeesFromPaise(duePaise) : '',
    );
    final utrCtrl = TextEditingController();
    final paidFromCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    String mode = 'neft';
    String allocatePoId = '';
    List<Map<String, dynamic>> duePos = const [];
    bool loadedPos = false;
    bool saving = false;
    String? err;

    Future<void> loadOpenPos(StateSetter setModal) async {
      try {
        final res = await widget.api.fetchPurchases(supplierId: supId);
        final list = invList(res['items'])
            .where((po) => invInt(po['due_paise']) > 0)
            .toList();
        setModal(() => duePos = list);
      } catch (_) {}
    }

    final done = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => InvModalScope(
        disposables: [amtCtrl, utrCtrl, paidFromCtrl, notesCtrl],
        child: StatefulBuilder(
          builder: (ctx, setModal) {
            if (!loadedPos && supId.isNotEmpty) {
              loadedPos = true;
              Future.microtask(() => loadOpenPos(setModal));
            }
            const utrRequiredModes = {
              'neft',
              'rtgs',
              'imps',
              'bank_transfer',
              'upi',
            };
            final requiresUtr = utrRequiredModes.contains(mode);

            return PosGradientModal(
              eyebrow: 'RECORD REAL BANK PAYOUT',
              title: invStr(sup['name']),
              subtitle: 'Payable Due: ${PosFormat.inr(duePaise)}',
              icon: Icons.account_balance_outlined,
              maxWidth: 500,
              maxHeight: 610,
              onClose: saving ? null : () => Navigator.of(ctx).pop(false),
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: amtCtrl,
                            keyboardType: const TextInputType.numberWithOptions(
                              decimal: true,
                            ),
                            decoration: const InputDecoration(
                              labelText: 'Amount (₹) *',
                              prefixText: '₹ ',
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            isExpanded: true,
                            initialValue: mode,
                            decoration: const InputDecoration(
                              labelText: 'Payment Mode *',
                            ),
                            items: const [
                              DropdownMenuItem(
                                value: 'neft',
                                child: Text('NEFT'),
                              ),
                              DropdownMenuItem(
                                value: 'rtgs',
                                child: Text('RTGS'),
                              ),
                              DropdownMenuItem(
                                value: 'imps',
                                child: Text('IMPS'),
                              ),
                              DropdownMenuItem(
                                value: 'bank_transfer',
                                child: Text('Bank Transfer'),
                              ),
                              DropdownMenuItem(
                                value: 'upi',
                                child: Text('UPI'),
                              ),
                              DropdownMenuItem(
                                value: 'cheque',
                                child: Text('Cheque'),
                              ),
                              DropdownMenuItem(
                                value: 'cash',
                                child: Text('Cash'),
                              ),
                            ],
                            onChanged: (v) => setModal(() => mode = v ?? 'neft'),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: utrCtrl,
                      decoration: InputDecoration(
                        labelText: requiresUtr
                            ? 'UTR / Bank Reference Number *'
                            : 'UTR / Reference (Optional)',
                        hintText: 'HDFCN202612010001',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: paidFromCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Paid From Account',
                        hintText: 'Company Current A/C',
                      ),
                    ),
                    const SizedBox(height: 10),
                    DropdownButtonFormField<String>(
                      isExpanded: true,
                      initialValue: duePos.any((po) =>
                              invStr(po['id'], fallback: '') == allocatePoId)
                          ? allocatePoId
                          : '',
                      decoration: const InputDecoration(
                        labelText: 'Allocate To PO (optional)',
                      ),
                      items: [
                        const DropdownMenuItem(
                          value: '',
                          child: Text('Auto FIFO oldest due PO'),
                        ),
                        ...duePos.map((po) => DropdownMenuItem<String>(
                              value: invStr(po['id'], fallback: ''),
                              child: Text(
                                '${invStr(po['number'])} (Due ${PosFormat.inr(invInt(po['due_paise']))})',
                                overflow: TextOverflow.ellipsis,
                              ),
                            )),
                      ],
                      onChanged: (v) => setModal(() => allocatePoId = v ?? ''),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: notesCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Notes',
                        hintText: 'Remittance note',
                      ),
                    ),
                    if (err != null) ...[
                      const SizedBox(height: 10),
                      PosErrorBanner(message: err!),
                    ],
                  ],
                ),
              ),
              footer: Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.end,
                children: [
                  TextButton(
                    style: invTextButtonStyle(),
                    onPressed:
                        saving ? null : () => Navigator.of(ctx).pop(false),
                    child: const Text('Cancel'),
                  ),
                  ElevatedButton(
                    style: invPrimaryButtonStyle(
                      backgroundColor: PosTheme.emerald,
                    ),
                    onPressed: saving
                        ? null
                        : () async {
                            final paise = invPaiseFromRupees(amtCtrl.text);
                            if (paise <= 0) {
                              setModal(
                                () => err = 'Enter a valid payout amount.',
                              );
                              return;
                            }
                            if (requiresUtr && utrCtrl.text.trim().isEmpty) {
                              setModal(
                                () => err =
                                    'UTR / Bank Reference Number is required for ${mode.toUpperCase()} payouts.',
                              );
                              return;
                            }
                            setModal(() {
                              saving = true;
                              err = null;
                            });
                            try {
                              await widget.api.recordSupplierPayment(
                                supId,
                                {
                                  'amount_paise': paise,
                                  'payment_mode': mode,
                                  'utr_reference': utrCtrl.text.trim().isEmpty
                                      ? null
                                      : utrCtrl.text.trim(),
                                  'paid_from_account':
                                      paidFromCtrl.text.trim().isEmpty
                                          ? null
                                          : paidFromCtrl.text.trim(),
                                  'purchase_order_id':
                                      allocatePoId.isEmpty ? null : allocatePoId,
                                  'notes': notesCtrl.text.trim().isEmpty
                                      ? null
                                      : notesCtrl.text.trim(),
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
                    child: Text(
                      saving ? 'Recording...' : 'Confirm Bank Payout',
                    ),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
    if (done == true) {
      PosToast.success('Bank payout recorded and allocated to payable ledger.');
      _load();
    }
  }

  Future<void> _confirmDeleteSupplier(Map<String, dynamic> sup) async {
    final id = invStr(sup['id'], fallback: '');
    final name = invStr(sup['name'], fallback: 'Supplier');
    bool busy = false;
    final confirmed = await PosModal.show<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModal) => PosGradientModal(
          eyebrow: 'DELETE SUPPLIER',
          title: 'Delete $name?',
          subtitle:
              'Historical purchase orders and ledger entries remain preserved.',
          icon: Icons.delete_outline_rounded,
          maxWidth: 420,
          maxHeight: 270,
          onClose: busy ? null : () => Navigator.of(ctx).pop(false),
          body: Padding(
            padding: const EdgeInsets.all(18),
            child: Text(
              'This removes $name from your active vendor directory. Existing historical purchase orders and ledger entries are preserved.',
              style: const TextStyle(fontSize: 13),
            ),
          ),
          footer: Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.end,
            children: [
              TextButton(
                style: invTextButtonStyle(),
                onPressed: busy ? null : () => Navigator.of(ctx).pop(false),
                child: const Text('Cancel'),
              ),
              ElevatedButton(
                style: invPrimaryButtonStyle(backgroundColor: PosTheme.rose),
                onPressed: busy
                    ? null
                    : () async {
                        setModal(() => busy = true);
                        try {
                          await widget.api.deleteSupplier(id);
                          if (ctx.mounted) Navigator.of(ctx).pop(true);
                        } catch (e) {
                          if (ctx.mounted) {
                            setModal(() => busy = false);
                            PosToast.error(humanizePosError(e));
                          }
                        }
                      },
                child: Text(busy ? 'Deleting...' : 'Delete'),
              ),
            ],
          ),
        ),
      ),
    );
    if (confirmed == true) {
      PosToast.warning('Removed supplier $name.');
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && _suppliers.isEmpty) {
      return PosErrorState(error: _error, onRetry: _load);
    }

    int activeCount = 0;
    int inactiveCount = 0;
    for (final s in _suppliers) {
      if (invStr(s['status'], fallback: 'active').toLowerCase() == 'inactive') {
        inactiveCount++;
      } else {
        activeCount++;
      }
    }

    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = _suppliers.where((s) {
      final st = invStr(s['status'], fallback: 'active').toLowerCase();
      if (_statusFilter == 'active' && st == 'inactive') return false;
      if (_statusFilter == 'inactive' && st != 'inactive') return false;
      if (q.isNotEmpty) {
        final hay =
            '${invStr(s['name'], fallback: '')} ${invStr(s['supplier_code'], fallback: '')} ${invStr(s['contact_name'], fallback: '')} ${invStr(s['phone'], fallback: '')} ${invStr(s['email'], fallback: '')} ${invStr(s['gstin'], fallback: '')}'
                .toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();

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
              title: 'Suppliers',
              subtitle:
                  'Onboard vendors with instant Supplier Portal logins, manage KYC & bank details, and record payouts',
              loading: _loading,
              onRefresh: _load,
              actions: [
                if (_canManage)
                  ElevatedButton.icon(
                    key: const ValueKey('supplier-create-btn'),
                    style: invPrimaryButtonStyle(),
                    onPressed: () => _openCreateOrEditSupplierModal(),
                    icon: const Icon(Icons.add_rounded, size: 16),
                    label: const Text('Add Supplier'),
                  ),
              ],
              bottomStrip: Wrap(
                spacing: 10,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 320),
                    child: TextField(
                      controller: _searchCtrl,
                      onChanged: (_) => setState(() {}),
                      decoration: InputDecoration(
                        hintText: 'Search supplier name, phone, email, GSTIN...',
                        isDense: true,
                        prefixIcon: const Icon(Icons.search_rounded, size: 16),
                        suffixIcon: _searchCtrl.text.isEmpty
                            ? null
                            : IconButton(
                                onPressed: () =>
                                    setState(() => _searchCtrl.clear()),
                                icon:
                                    const Icon(Icons.close_rounded, size: 16),
                              ),
                      ),
                    ),
                  ),
                  InvTabChip(
                    label: 'All',
                    count: _suppliers.length,
                    active: _statusFilter == 'all',
                    onTap: () => setState(() => _statusFilter = 'all'),
                  ),
                  InvTabChip(
                    label: 'Active',
                    count: activeCount,
                    active: _statusFilter == 'active',
                    accent: PosTheme.emerald,
                    onTap: () => setState(() => _statusFilter = 'active'),
                  ),
                  InvTabChip(
                    label: 'Inactive',
                    count: inactiveCount,
                    active: _statusFilter == 'inactive',
                    accent: PosTheme.mutedInkOf(context),
                    onTap: () => setState(() => _statusFilter = 'inactive'),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (_loading && _suppliers.isEmpty)
              const Padding(
                padding: EdgeInsets.all(36),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (filtered.isEmpty)
              const PosEmptyState(
                icon: Icons.handshake_outlined,
                title: 'No suppliers found',
                subtitle:
                    'Add vendors with their phone, email, and portal password so they can quote and deliver purchase orders.',
              )
            else
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: filtered.map((s) {
                  final hasPortal = s['has_login'] == true || s['user_id'] != null;
                  final isAct =
                      invStr(s['status'], fallback: 'active').toLowerCase() !=
                          'inactive';
                  final duePaise = invInt(s['due_paise'] ?? s['payable_paise']);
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
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Wrap(
                                    spacing: 6,
                                    runSpacing: 4,
                                    crossAxisAlignment:
                                        WrapCrossAlignment.center,
                                    children: [
                                      Text(
                                        invStr(s['name']),
                                        style: const TextStyle(
                                          fontSize: 14.5,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                      InvStatusPill(
                                        label: isAct ? 'Active' : 'Inactive',
                                        color: isAct
                                            ? PosTheme.emerald
                                            : PosTheme.mutedInkOf(context),
                                      ),
                                      if (hasPortal)
                                        const InvStatusPill(
                                          label: 'Portal Active',
                                          color: PosTheme.sky,
                                        ),
                                    ],
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    '${invStr(s['supplier_code'], fallback: 'SUP')} · ${invStr(s['phone'], fallback: invStr(s['email']))} · GSTIN: ${invStr(s['gstin'])}',
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      color: PosTheme.mutedInkOf(context),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            if (duePaise > 0) ...[
                              const SizedBox(width: 8),
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  Text(
                                    'Due ${PosFormat.inr(duePaise)}',
                                    style: const TextStyle(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w900,
                                      color: PosTheme.rose,
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            OutlinedButton.icon(
                              style: invOutlinedButtonStyle(),
                              onPressed: () => _openSupplierProductsModal(s),
                              icon: const Icon(Icons.link_rounded, size: 15),
                              label: const Text('Products'),
                            ),
                            if (_canManage) ...[
                              OutlinedButton.icon(
                                style: invOutlinedButtonStyle(),
                                onPressed: () => _openSupplierPaymentModal(s),
                                icon: const Icon(Icons.payments_outlined,
                                    size: 15),
                                label: const Text('Record Payout'),
                              ),
                              OutlinedButton(
                                style: invOutlinedButtonStyle(),
                                onPressed: () =>
                                    _openCreateOrEditSupplierModal(existing: s),
                                child: const Text('Edit'),
                              ),
                              IconButton(
                                tooltip: 'Delete supplier',
                                onPressed: () => _confirmDeleteSupplier(s),
                                icon: const Icon(
                                  Icons.delete_outline_rounded,
                                  size: 18,
                                  color: PosTheme.rose,
                                ),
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
