import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';

/// Returned by CustomerPickerDialog so callers distinguish "Cancel" (null) from "Walk-in / Clear selection".
class CustomerSelectionResult {
  final PosCustomer? customer;
  final bool cleared;

  const CustomerSelectionResult({this.customer, this.cleared = false});
}

/// Exact Image 3 Match: "Select Customer" & "Quick Add Customer" Popup using canonical PosGradientModal:
///  - Vibrant purple-violet gradient header with CUSTOMER eyebrow, "Select Customer", live count (e.g. 3/3),
///    translucent "+ Quick Add Customer" pill CTA, and circular X button
///  - Purple-bordered rounded search bar ("Search by name or phone...")
///  - Highlighted "No customer / Clear selection (Walk-in checkout)" card with purple check circle
///  - Colorful circular letter avatar rows (Emerald, Amber, Sky, Rose...) + phone icon + phone number
class CustomerPickerDialog extends StatefulWidget {
  final PosApiClient api;
  final PosCustomer? currentCustomer;

  const CustomerPickerDialog({
    super.key,
    required this.api,
    this.currentCustomer,
  });

  @override
  State<CustomerPickerDialog> createState() => _CustomerPickerDialogState();
}

class _CustomerPickerDialogState extends State<CustomerPickerDialog> {
  final _searchCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _gstinCtrl = TextEditingController();

  List<PosCustomer> _allCustomers = [];
  bool _loading = true;
  bool _creating = false;
  bool _quickAddMode = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadCustomers('');
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _nameCtrl.dispose();
    _phoneCtrl.dispose();
    _emailCtrl.dispose();
    _gstinCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadCustomers(String q) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await widget.api.searchCustomers(q);
      if (mounted) {
        setState(() {
          _allCustomers = list;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = e.toString();
        });
      }
    }
  }

  List<PosCustomer> get _filtered {
    final q = _searchCtrl.text.trim().toLowerCase();
    if (q.isEmpty) return _allCustomers;
    return _allCustomers.where((c) {
      return c.name.toLowerCase().contains(q) ||
          c.phone.toLowerCase().contains(q) ||
          (c.email?.toLowerCase().contains(q) ?? false);
    }).toList();
  }

  Future<void> _createCustomer() async {
    final name = _nameCtrl.text.trim();
    final phone = _phoneCtrl.text.trim();
    if (name.isEmpty || phone.isEmpty) {
      setState(() => _error = 'Customer name and phone number are required.');
      return;
    }
    setState(() {
      _creating = true;
      _error = null;
    });
    try {
      final created = await widget.api.createCustomer(
        name: name,
        phone: phone,
        email: _emailCtrl.text.trim(),
        gstin: _gstinCtrl.text.trim(),
      );
      if (mounted) {
        Navigator.of(context).pop(CustomerSelectionResult(customer: created));
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _creating = false;
          _error = e.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final filtered = _filtered;

    return PosGradientModal(
      eyebrow: 'CUSTOMER',
      title: _quickAddMode ? 'Quick Add Customer' : 'Select Customer',
      subtitle: _quickAddMode ? 'Create & attach immediately' : '${filtered.length}/${_allCustomers.length}',
      icon: _quickAddMode ? Icons.person_add_alt_1_rounded : Icons.groups_rounded,
      maxWidth: 450,
      maxHeight: 620,
      headerAction: PosGradientModal.headerPillButton(
        icon: _quickAddMode ? Icons.arrow_back_rounded : Icons.person_add_alt_1_rounded,
        label: _quickAddMode ? 'Back to List' : 'Quick Add Customer',
        onTap: () => setState(() {
          _quickAddMode = !_quickAddMode;
          _error = null;
        }),
      ),
      body: _quickAddMode ? _buildQuickAddForm() : _buildCustomerList(filtered),
    );
  }

  Widget _buildCustomerList(List<PosCustomer> filtered) {
    final dark = PosTheme.isDark(context);
    final isWalkIn = widget.currentCustomer == null;

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        // Exact Image 3 Purple-Bordered Search Input
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
          child: TextField(
            controller: _searchCtrl,
            onChanged: (_) => setState(() {}),
            onSubmitted: _loadCustomers,
            decoration: InputDecoration(
              hintText: 'Search by name or phone...',
              filled: true,
              fillColor: dark ? PosTheme.surfaceMutedDark : Colors.white,
              prefixIcon: Icon(Icons.search_rounded, size: 19, color: PosTheme.mutedInkOf(context)),
              suffixIcon: _searchCtrl.text.isNotEmpty
                  ? IconButton(
                      icon: const Icon(Icons.close_rounded, size: 16),
                      onPressed: () {
                        _searchCtrl.clear();
                        setState(() {});
                      },
                    )
                  : null,
              contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: const BorderSide(color: PosTheme.accentViolet, width: 1.6),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: const BorderSide(color: PosTheme.heroPurple, width: 1.8),
              ),
            ),
          ),
        ),

        if (_error != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: PosTheme.roseBg,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: PosTheme.roseBorder),
              ),
              child: Text(_error!, style: const TextStyle(color: PosTheme.rose, fontSize: 12)),
            ),
          ),

        Flexible(
          child: _loading
              ? const Padding(
                  padding: EdgeInsets.symmetric(vertical: 42),
                  child: Center(child: CircularProgressIndicator()),
                )
              : ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.fromLTRB(16, 2, 16, 18),
                  children: [
                    // Exact Image 3 Highlighted "No customer" Walk-in Card
                    InkWell(
                      onTap: () => Navigator.of(context).pop(const CustomerSelectionResult(cleared: true)),
                      borderRadius: BorderRadius.circular(16),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                        decoration: BoxDecoration(
                          color: isWalkIn
                              ? (dark ? PosTheme.accentViolet.withValues(alpha: 0.16) : PosTheme.accentFaint)
                              : PosTheme.surfaceOf(context),
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(
                            color: isWalkIn ? PosTheme.accentSoft : PosTheme.borderOf(context),
                            width: isWalkIn ? 1.4 : 1,
                          ),
                        ),
                        child: Row(
                          children: [
                            Container(
                              width: 38,
                              height: 38,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: PosTheme.mutedSurfaceOf(context),
                              ),
                              child: Icon(Icons.highlight_off_rounded, size: 19, color: PosTheme.mutedInkOf(context)),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'No customer',
                                    style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: PosTheme.inkOf(context)),
                                  ),
                                  Text(
                                    'Clear selection (Walk-in checkout)',
                                    style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(context)),
                                  ),
                                ],
                              ),
                            ),
                            if (isWalkIn)
                              Container(
                                width: 24,
                                height: 24,
                                decoration: const BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: PosTheme.accentViolet,
                                ),
                                child: const Icon(Icons.check_rounded, size: 15, color: Colors.white),
                              ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),

                    if (filtered.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 28),
                        child: Center(
                          child: Text(
                            'No matching customers found.',
                            style: TextStyle(fontSize: 12.5, color: PosTheme.mutedInkOf(context)),
                          ),
                        ),
                      )
                    else
                      ...filtered.asMap().entries.map((entry) {
                        final idx = entry.key;
                        final c = entry.value;
                        final selected = widget.currentCustomer?.id == c.id;
                        final letter = c.name.trim().isNotEmpty ? c.name.trim()[0].toUpperCase() : '?';
                        final tone = PosTheme.categoryAvatarColors[idx % PosTheme.categoryAvatarColors.length];

                        return Padding(
                          padding: const EdgeInsets.only(bottom: 6),
                          child: InkWell(
                            onTap: () => Navigator.of(context).pop(CustomerSelectionResult(customer: c)),
                            borderRadius: BorderRadius.circular(14),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
                              decoration: BoxDecoration(
                                color: selected
                                    ? (dark ? PosTheme.accentViolet.withValues(alpha: 0.16) : PosTheme.accentFaint)
                                    : Colors.transparent,
                                borderRadius: BorderRadius.circular(14),
                                border: selected ? Border.all(color: PosTheme.accentSoft) : null,
                              ),
                              child: Row(
                                children: [
                                  Container(
                                    width: 38,
                                    height: 38,
                                    decoration: BoxDecoration(shape: BoxShape.circle, color: tone),
                                    child: Center(
                                      child: Text(
                                        letter,
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontWeight: FontWeight.w800,
                                          fontSize: 15,
                                        ),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          c.name,
                                          style: TextStyle(
                                            fontSize: 13.5,
                                            fontWeight: FontWeight.w700,
                                            color: PosTheme.inkOf(context),
                                          ),
                                        ),
                                        const SizedBox(height: 1.5),
                                        Row(
                                          children: [
                                            Icon(Icons.phone_outlined, size: 12, color: PosTheme.mutedInkOf(context)),
                                            const SizedBox(width: 4),
                                            Text(
                                              c.phone.isNotEmpty ? c.phone : 'No phone number',
                                              style: TextStyle(
                                                fontSize: 11.8,
                                                color: PosTheme.mutedInkOf(context),
                                                fontFamily: c.phone.isNotEmpty ? 'monospace' : null,
                                              ),
                                            ),
                                            if (c.loyaltyPoints > 0) ...[
                                              const SizedBox(width: 8),
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                                                decoration: BoxDecoration(
                                                  color: PosTheme.accentFaint,
                                                  borderRadius: BorderRadius.circular(999),
                                                ),
                                                child: Text(
                                                  '${c.loyaltyPoints} pts',
                                                  style: const TextStyle(
                                                    fontSize: 10,
                                                    fontWeight: FontWeight.w700,
                                                    color: PosTheme.accentViolet,
                                                  ),
                                                ),
                                              ),
                                            ],
                                            if (c.priceListId != null && c.priceListId!.isNotEmpty) ...[
                                              const SizedBox(width: 6),
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                                                decoration: BoxDecoration(
                                                  color: PosTheme.emeraldBg,
                                                  borderRadius: BorderRadius.circular(999),
                                                  border: Border.all(color: PosTheme.emeraldBorder),
                                                ),
                                                child: const Text(
                                                  'B2B / Rate',
                                                  style: TextStyle(
                                                    fontSize: 9.5,
                                                    fontWeight: FontWeight.w700,
                                                    color: PosTheme.emerald,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ],
                                        ),
                                      ],
                                    ),
                                  ),
                                  if (selected)
                                    Container(
                                      width: 24,
                                      height: 24,
                                      decoration: const BoxDecoration(
                                        shape: BoxShape.circle,
                                        color: PosTheme.accentViolet,
                                      ),
                                      child: const Icon(Icons.check_rounded, size: 15, color: Colors.white),
                                    ),
                                ],
                              ),
                            ),
                          ),
                        );
                      }),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _buildQuickAddForm() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          TextField(
            controller: _nameCtrl,
            autofocus: true,
            decoration: const InputDecoration(
              labelText: 'Customer Name *',
              prefixIcon: Icon(Icons.person_outline_rounded, size: 18),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _phoneCtrl,
            keyboardType: TextInputType.phone,
            decoration: const InputDecoration(
              labelText: 'Mobile Number *',
              hintText: '9876543210',
              prefixIcon: Icon(Icons.phone_outlined, size: 18),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _emailCtrl,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(
              labelText: 'Email (Optional)',
              prefixIcon: Icon(Icons.email_outlined, size: 18),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _gstinCtrl,
            textCapitalization: TextCapitalization.characters,
            decoration: const InputDecoration(
              labelText: 'GSTIN (Optional — B2B Tax Invoice)',
              prefixIcon: Icon(Icons.receipt_long_outlined, size: 18),
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(_error!, style: const TextStyle(color: PosTheme.rose, fontSize: 12)),
          ],
          const SizedBox(height: 18),
          SizedBox(
            height: 44,
            child: ElevatedButton.icon(
              onPressed: _creating ? null : _createCustomer,
              icon: _creating
                  ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                  : const Icon(Icons.check_rounded, size: 18),
              label: Text(_creating ? 'Creating...' : 'Create & Select Customer'),
            ),
          ),
        ],
      ),
    );
  }
}
