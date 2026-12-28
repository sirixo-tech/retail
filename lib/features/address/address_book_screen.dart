import 'dart:async';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:uuid/uuid.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_glass.dart';

/// Taza Delivery Location Picker & Saved Address Book
/// - Live Google Maps / OSM proxy address autocomplete (`/api/v1/public/maps/autocomplete`
///   & `/place-details`)
/// - Real device GPS `Use Current Location` via `geolocator` + `/public/maps/reverse-geocode`
/// - Manual address entry form & synced saved addresses (`/api/v1/public/shopper/addresses`)
class AddressBookScreen extends StatefulWidget {
  const AddressBookScreen({super.key, this.selectMode = false});

  final bool selectMode;

  @override
  State<AddressBookScreen> createState() => _AddressBookScreenState();
}

class _AddressBookScreenState extends State<AddressBookScreen> {
  static const _uuid = Uuid();

  final TextEditingController _searchCtrl = TextEditingController();
  Timer? _debounce;
  List<PlacePrediction> _predictions = const [];
  bool _searchingPlaces = false;
  bool _locatingGps = false;

  @override
  void dispose() {
    _debounce?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  void _onSearchChanged(String q) {
    _debounce?.cancel();
    if (q.trim().length < 2) {
      setState(() {
        _predictions = const [];
        _searchingPlaces = false;
      });
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 300), () async {
      if (!mounted) return;
      final state = AppStateScope.of(context);
      setState(() => _searchingPlaces = true);
      try {
        final results = await state.api.mapsAutocomplete(
          q.trim(),
          lat: state.activeAddress?.lat,
          lng: state.activeAddress?.lng,
        );
        if (!mounted) return;
        setState(() {
          _predictions = results;
          _searchingPlaces = false;
        });
      } catch (_) {
        if (!mounted) return;
        setState(() => _searchingPlaces = false);
      }
    });
  }

  Future<void> _pickPrediction(PlacePrediction prediction) async {
    final state = AppStateScope.of(context);
    PlaceDetailsResult? details;
    try {
      details = await state.api.mapsPlaceDetails(prediction.placeId);
    } catch (_) {
      details = null;
    }
    if (!mounted) return;
    _searchCtrl.clear();
    setState(() => _predictions = const []);
    final prefill = ShopperAddress(
      id: _uuid.v4(),
      label: 'Home',
      line1: details?.line1 ?? prediction.mainText ?? prediction.description,
      city: details?.city ?? '',
      state: details?.state,
      pincode: details?.pincode ?? '',
      lat: details?.lat ?? prediction.lat,
      lng: details?.lng ?? prediction.lng,
      isDefault: state.addresses.isEmpty,
    );
    await _openAddressForm(prefill: prefill);
  }

  Future<void> _useCurrentGpsLocation() async {
    if (_locatingGps) return;
    setState(() => _locatingGps = true);
    try {
      final serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) {
        UserToast.warning(
          'Location services are off. Enable GPS or enter your address manually.',
        );
        if (mounted) await _openAddressForm();
        return;
      }

      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        UserToast.warning(
          'Location permission denied. Search or enter your address manually.',
        );
        if (mounted) await _openAddressForm();
        return;
      }

      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 10),
        ),
      );
      if (!mounted) return;
      final state = AppStateScope.of(context);
      final rev = await state.api.mapsReverseGeocode(
        pos.latitude,
        pos.longitude,
      );
      if (!mounted) return;
      final prefill = ShopperAddress(
        id: _uuid.v4(),
        label: 'Home',
        line1: rev?.line1 ?? rev?.formattedAddress ?? '',
        city: rev?.city ?? '',
        state: rev?.state,
        pincode: rev?.pincode ?? '',
        lat: rev?.lat ?? pos.latitude,
        lng: rev?.lng ?? pos.longitude,
        isDefault: state.addresses.isEmpty,
      );
      await _openAddressForm(prefill: prefill);
    } catch (_) {
      if (!mounted) return;
      UserToast.warning(
        'Could not detect current GPS location. Enter your address manually.',
      );
      await _openAddressForm();
    } finally {
      if (mounted) setState(() => _locatingGps = false);
    }
  }

  Future<void> _openAddressForm({
    ShopperAddress? existing,
    ShopperAddress? prefill,
  }) async {
    final state = AppStateScope.of(context);
    final saved = await showModalBottomSheet<ShopperAddress>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _AddressFormSheet(
        state: state,
        existing: existing,
        prefill: prefill,
      ),
    );
    if (saved != null &&
        mounted &&
        widget.selectMode &&
        Navigator.of(context).canPop()) {
      Navigator.of(context).pop(saved);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final addresses = state.addresses;
    final activeId = state.activeAddress?.id;

    return Scaffold(
      backgroundColor: taza.canvas,
      appBar: AppBar(
        backgroundColor: taza.surface,
        elevation: 0,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Divider(height: 1, color: taza.border),
        ),
        title: const Text('Delivery Location'),
        actions: [
          TextButton.icon(
            onPressed: () => _openAddressForm(),
            icon: Icon(
              Icons.add_location_alt_outlined,
              size: 18,
              color: taza.brand,
            ),
            label: Text(
              'Add New',
              style: TextStyle(fontWeight: FontWeight.w700, color: taza.brand),
            ),
          ),
        ],
      ),
      body: RefreshIndicator(
        color: taza.brand,
        onRefresh: state.refreshAddresses,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 36),
          children: [
          // Live Maps Proxy Autocomplete Search Box
          TextField(
            key: const Key('address_maps_autocomplete_input'),
            controller: _searchCtrl,
            onChanged: _onSearchChanged,
            decoration: InputDecoration(
              hintText: 'Search area, street, building or pincode...',
              prefixIcon: Icon(Icons.search_rounded, color: taza.brand),
              suffixIcon: _searchingPlaces
                  ? const Padding(
                      padding: EdgeInsets.all(12),
                      child: SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                    )
                  : (_searchCtrl.text.isNotEmpty
                      ? IconButton(
                          onPressed: () {
                            _searchCtrl.clear();
                            _onSearchChanged('');
                          },
                          icon: const Icon(Icons.close_rounded, size: 18),
                        )
                      : null),
            ),
          ),
          if (_predictions.isNotEmpty) ...[
            const SizedBox(height: 8),
            Material(
              color: taza.surface,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
                side: BorderSide(color: taza.border),
              ),
              clipBehavior: Clip.antiAlias,
              child: Column(
                children: _predictions.map((p) {
                  return ListTile(
                    dense: true,
                    leading: Icon(
                      Icons.place_outlined,
                      color: taza.brand,
                      size: 20,
                    ),
                    title: Text(
                      p.mainText ?? p.description,
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 13.5,
                        color: taza.ink,
                      ),
                    ),
                    subtitle: p.secondaryText != null
                        ? Text(
                            p.secondaryText!,
                            style: TextStyle(
                              fontSize: 12,
                              color: taza.inkMuted,
                            ),
                          )
                        : null,
                    onTap: () => _pickPrediction(p),
                  );
                }).toList(),
              ),
            ),
          ],

          const SizedBox(height: 14),

          // Real GPS Use Current Location Card (via geolocator + /public/maps/reverse-geocode)
          InkWell(
            key: const Key('address_use_current_location_btn'),
            onTap: _locatingGps ? null : _useCurrentGpsLocation,
            borderRadius: BorderRadius.circular(16),
            child: Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: taza.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: taza.border),
              ),
              child: Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: taza.peachSoft,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: _locatingGps
                        ? SizedBox(
                            width: 19,
                            height: 19,
                            child: CircularProgressIndicator(
                              strokeWidth: 2.2,
                              color: taza.brand,
                            ),
                          )
                        : Icon(
                            Icons.my_location_rounded,
                            color: taza.brand,
                            size: 20,
                          ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _locatingGps
                              ? 'Detecting current GPS location...'
                              : 'Use Current Location',
                          style: TazaType.sectionTitle(
                            size: 15,
                            color: taza.brand,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Using GPS to find the closest stores & reverse-geocode your street',
                          style: TextStyle(fontSize: 12, color: taza.inkMuted),
                        ),
                      ],
                    ),
                  ),
                  Icon(Icons.chevron_right_rounded, color: taza.inkMuted),
                ],
              ),
            ),
          ),

          const SizedBox(height: 20),

          SectionHeader(
            title: 'Saved Addresses',
            subtitle: state.isSignedIn
                ? 'Synced across all stores on SelfX Shop'
                : 'Sign in to sync addresses across devices',
            actionLabel: '+ Add',
            onAction: () => _openAddressForm(),
          ),
          const SizedBox(height: 12),

          if (addresses.isEmpty)
            EmptyStateView(
              icon: Icons.location_off_outlined,
              title: 'No saved addresses yet',
              subtitle:
                  'Search your area, use GPS, or enter your address to unlock accurate delivery estimates.',
              ctaLabel: 'Add Delivery Address',
              onCtaPressed: () => _openAddressForm(),
            )
          else
            ...addresses.map((addr) {
              final selected = addr.id == activeId;
              final icon = switch (addr.label.toLowerCase()) {
                'work' => Icons.work_outline_rounded,
                'home' => Icons.home_outlined,
                _ => Icons.place_outlined,
              };
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: InkWell(
                  onTap: () async {
                    await state.selectActiveAddress(addr);
                    if (!context.mounted) return;
                    UserToast.success('Location set to ${addr.label}');
                    if (widget.selectMode && Navigator.of(context).canPop()) {
                      Navigator.of(context).pop(addr);
                    }
                  },
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: selected ? taza.peachSoft : taza.surface,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(
                        color: selected ? taza.brand : taza.border,
                        width: selected ? 1.5 : 1,
                      ),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(
                            color: selected ? taza.brand : taza.highlightTile,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Icon(
                            icon,
                            color: selected ? Colors.white : taza.cocoa,
                            size: 20,
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Text(
                                    addr.label,
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 14.5,
                                      color: taza.ink,
                                    ),
                                  ),
                                  if (addr.isDefault) ...[
                                    const SizedBox(width: 8),
                                    const TazaMintBadge(
                                      label: 'DEFAULT',
                                      fontSize: 9.5,
                                    ),
                                  ],
                                ],
                              ),
                              const SizedBox(height: 4),
                              Text(
                                addr.formattedLine,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        IconButton(
                          key: Key('address_actions_${addr.id}'),
                          icon: Icon(
                            Icons.more_vert_rounded,
                            color: taza.inkMuted,
                          ),
                          onPressed: () async {
                            final action = await showTazaActionSheet<String>(
                              context: context,
                              title: addr.label,
                              subtitle: addr.formattedLine,
                              actions: [
                                const TazaSheetAction(
                                  value: 'edit',
                                  label: 'Edit address',
                                  icon: Icons.edit_outlined,
                                ),
                                if (!addr.isDefault)
                                  const TazaSheetAction(
                                    value: 'default',
                                    label: 'Set as Default',
                                    icon: Icons.check_circle_outline_rounded,
                                  ),
                                const TazaSheetAction(
                                  value: 'delete',
                                  label: 'Delete address',
                                  icon: Icons.delete_outline_rounded,
                                  isDestructive: true,
                                ),
                              ],
                            );
                            if (action == null || !context.mounted) return;
                            if (action == 'edit') {
                              await _openAddressForm(existing: addr);
                            } else if (action == 'default') {
                              try {
                                await state.saveAddress(
                                  addr.copyWith(isDefault: true),
                                  isEdit: true,
                                );
                                UserToast.success(
                                  '${addr.label} set as default',
                                );
                              } catch (e) {
                                UserToast.error(e.toString());
                              }
                            } else if (action == 'delete') {
                              try {
                                await state.deleteAddress(addr.id);
                                UserToast.info('Address deleted');
                              } catch (e) {
                                UserToast.error(e.toString());
                              }
                            }
                          },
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
    );
  }
}

class _AddressFormSheet extends StatefulWidget {
  const _AddressFormSheet({
    required this.state,
    this.existing,
    this.prefill,
  });

  final AppState state;
  final ShopperAddress? existing;
  final ShopperAddress? prefill;

  @override
  State<_AddressFormSheet> createState() => _AddressFormSheetState();
}

class _AddressFormSheetState extends State<_AddressFormSheet> {
  static const Uuid _uuid = Uuid();

  late String _label;
  late bool _isDefault;
  late final TextEditingController _line1Ctrl;
  late final TextEditingController _landmarkCtrl;
  late final TextEditingController _cityCtrl;
  late final TextEditingController _stateCtrl;
  late final TextEditingController _pincodeCtrl;
  late final TextEditingController _latCtrl;
  late final TextEditingController _lngCtrl;
  bool _saving = false;
  bool _reverseLoading = false;

  bool get _isEdit => widget.existing != null;

  @override
  void initState() {
    super.initState();
    final seed = widget.existing ?? widget.prefill;
    _label = seed?.label ?? 'Home';
    _isDefault = seed?.isDefault ?? false;
    _line1Ctrl = TextEditingController(text: seed?.line1 ?? '');
    _landmarkCtrl = TextEditingController(text: seed?.landmark ?? '');
    _cityCtrl = TextEditingController(text: seed?.city ?? '');
    _stateCtrl = TextEditingController(text: seed?.state ?? '');
    _pincodeCtrl = TextEditingController(text: seed?.pincode ?? '');
    _latCtrl = TextEditingController(
      text: seed?.lat != null ? seed!.lat!.toStringAsFixed(5) : '',
    );
    _lngCtrl = TextEditingController(
      text: seed?.lng != null ? seed!.lng!.toStringAsFixed(5) : '',
    );
  }

  @override
  void dispose() {
    _line1Ctrl.dispose();
    _landmarkCtrl.dispose();
    _cityCtrl.dispose();
    _stateCtrl.dispose();
    _pincodeCtrl.dispose();
    _latCtrl.dispose();
    _lngCtrl.dispose();
    super.dispose();
  }

  Future<void> _reverseGeocode() async {
    final lat = double.tryParse(_latCtrl.text.trim());
    final lng = double.tryParse(_lngCtrl.text.trim());
    if (lat == null || lng == null) {
      UserToast.warning(
        'Enter latitude & longitude first to reverse geocode.',
      );
      return;
    }
    setState(() => _reverseLoading = true);
    try {
      final res = await widget.state.api.mapsReverseGeocode(lat, lng);
      if (!mounted) return;
      if (res != null) {
        if (res.line1 != null && res.line1!.isNotEmpty) {
          _line1Ctrl.text = res.line1!;
        }
        if (res.city != null && res.city!.isNotEmpty) {
          _cityCtrl.text = res.city!;
        }
        if (res.state != null && res.state!.isNotEmpty) {
          _stateCtrl.text = res.state!;
        }
        if (res.pincode != null && res.pincode!.isNotEmpty) {
          _pincodeCtrl.text = res.pincode!;
        }
      }
    } catch (e) {
      UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _reverseLoading = false);
    }
  }

  Future<void> _save() async {
    if (_line1Ctrl.text.trim().isEmpty ||
        _cityCtrl.text.trim().isEmpty ||
        _pincodeCtrl.text.trim().length < 5) {
      UserToast.warning(
        'Please fill street address, city, and valid pincode.',
      );
      return;
    }
    setState(() => _saving = true);
    try {
      final addr = ShopperAddress(
        id: widget.existing?.id ?? _uuid.v4(),
        label: _label,
        recipientName: widget.state.shopper?.name,
        phone: widget.state.shopper?.phone,
        line1: _line1Ctrl.text.trim(),
        landmark:
            _landmarkCtrl.text.trim().isEmpty ? null : _landmarkCtrl.text.trim(),
        city: _cityCtrl.text.trim(),
        state: _stateCtrl.text.trim().isEmpty ? null : _stateCtrl.text.trim(),
        pincode: _pincodeCtrl.text.trim(),
        lat: double.tryParse(_latCtrl.text.trim()),
        lng: double.tryParse(_lngCtrl.text.trim()),
        isDefault: _isDefault || widget.state.addresses.isEmpty,
      );
      await widget.state.saveAddress(addr, isEdit: _isEdit);
      if (!mounted) return;
      UserToast.success('Delivery address saved');
      Navigator.of(context).pop(addr);
    } catch (e) {
      UserToast.error(e.toString());
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Material(
      color: taza.surface,
      borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          20,
          14,
          20,
          MediaQuery.of(context).viewInsets.bottom + 24,
        ),
        child: SingleChildScrollView(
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
              const SizedBox(height: 16),
              Text(
                _isEdit ? 'Edit Delivery Address' : 'Add New Delivery Address',
                style: TazaType.sectionTitle(size: 18, color: taza.ink),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: ['Home', 'Work', 'Other'].map((tag) {
                  final selected = _label == tag;
                  return ChoiceChip(
                    label: Text(tag),
                    selected: selected,
                    selectedColor: taza.peachSoft,
                    side: BorderSide(
                      color: selected ? taza.brand : taza.border,
                    ),
                    labelStyle: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: selected ? taza.brand : taza.ink,
                    ),
                    onSelected: (_) => setState(() => _label = tag),
                  );
                }).toList(),
              ),
              const SizedBox(height: 14),
              TextField(
                controller: _line1Ctrl,
                decoration: const InputDecoration(
                  labelText: 'Flat / House No., Street / Area *',
                  hintText: 'House / Flat No., Street, Area',
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _landmarkCtrl,
                decoration: const InputDecoration(
                  labelText: 'Landmark (optional)',
                  hintText: 'Nearby landmark',
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _cityCtrl,
                      decoration: const InputDecoration(labelText: 'City *'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _pincodeCtrl,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(labelText: 'Pincode *'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _stateCtrl,
                decoration: const InputDecoration(
                  labelText: 'State (optional)',
                  hintText: 'e.g. Maharashtra, Karnataka',
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _latCtrl,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                        signed: true,
                      ),
                      decoration: const InputDecoration(
                        labelText: 'Latitude (optional)',
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _lngCtrl,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                        signed: true,
                      ),
                      decoration: const InputDecoration(
                        labelText: 'Longitude (optional)',
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: _reverseLoading ? null : _reverseGeocode,
                  icon: Icon(
                    Icons.my_location_rounded,
                    size: 16,
                    color: taza.brand,
                  ),
                  label: Text(
                    _reverseLoading
                        ? 'Detecting address...'
                        : 'Auto-fill address from coordinates',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: taza.brand,
                    ),
                  ),
                ),
              ),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: _isDefault,
                activeTrackColor: taza.brand,
                onChanged: (v) => setState(() => _isDefault = v),
                title: const Text(
                  'Set as default delivery address',
                  style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5),
                ),
              ),
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                height: 52,
                child: FilledButton(
                  onPressed: _saving ? null : _save,
                  child: _saving
                      ? const SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(
                            strokeWidth: 2.3,
                            color: Colors.white,
                          ),
                        )
                      : Text(
                          _isEdit ? 'Update Address' : 'Save & Use Address',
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
