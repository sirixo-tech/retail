import 'package:flutter/material.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';
import '../../widgets/driver_badges.dart';

/// Tab 4: Driver Account, Vehicle & License Editor, Alert & Theme Toggles,
/// Live GPS & Offline Queue Diagnostics, Server Config, and Sign Out.
class DriverAccountScreen extends StatefulWidget {
  const DriverAccountScreen({super.key, required this.state});

  final DriverState state;

  @override
  State<DriverAccountScreen> createState() => _DriverAccountScreenState();
}

class _DriverAccountScreenState extends State<DriverAccountScreen> {
  static const List<String> _vehicleTypes = [
    'Motorcycle',
    'Scooter',
    'EV Bike',
    'Bicycle',
    'Cargo Auto',
    'Mini Van',
    'Truck',
  ];

  late String _vehicleType;
  late TextEditingController _plateCtrl;
  late TextEditingController _licenseCtrl;
  late TextEditingController _noteCtrl;
  String? _hydratedDriverId;
  String? _hydratedVehicleSignature;
  bool _vehicleFormDirty = false;

  @override
  void initState() {
    super.initState();
    _plateCtrl = TextEditingController();
    _licenseCtrl = TextEditingController();
    _noteCtrl = TextEditingController();
    _hydrateFromDriver(force: true);
    widget.state.addListener(_onStateChanged);
  }

  @override
  void didUpdateWidget(covariant DriverAccountScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state != widget.state) {
      oldWidget.state.removeListener(_onStateChanged);
      widget.state.addListener(_onStateChanged);
    }
    _hydrateFromDriver();
  }

  void _onStateChanged() {
    final changed = _hydrateFromDriver();
    if (mounted) {
      setState(() {
        if (changed) {
          // Reactive rebuild with hydrated driver profile values
        }
      });
    }
  }

  bool _hydrateFromDriver({bool force = false}) {
    final d = widget.state.driver;
    final signature = d == null
        ? null
        : '${d.id}|${d.vehicleType}|${d.vehicleNumber ?? ''}|${d.licenseNumber ?? ''}|${d.note}';
    if (!force &&
        d != null &&
        d.id == _hydratedDriverId &&
        signature == _hydratedVehicleSignature) {
      return false;
    }
    final isNewDriver = d?.id != _hydratedDriverId;
    if (!force && !isNewDriver && _vehicleFormDirty) {
      return false;
    }
    _hydratedDriverId = d?.id;
    _hydratedVehicleSignature = signature;
    if (isNewDriver || force) {
      _vehicleFormDirty = false;
    }
    final rawType = (d?.vehicleType ?? 'Motorcycle').trim();
    _vehicleType = rawType.isEmpty ? _vehicleTypes.first : rawType;
    _plateCtrl.text = d?.vehicleNumber ?? '';
    _licenseCtrl.text = d?.licenseNumber ?? '';
    _noteCtrl.text = d?.note ?? '';
    return true;
  }

  @override
  void dispose() {
    widget.state.removeListener(_onStateChanged);
    _plateCtrl.dispose();
    _licenseCtrl.dispose();
    _noteCtrl.dispose();
    super.dispose();
  }

  Future<void> _saveSettings() async {
    final d = widget.state.driver;
    final ok = await widget.state.updatePartnerSettings(
      DriverSettingsPayload(
        sharePhone: d?.sharePhone ?? true,
        notifyNewOrder: d?.notifyNewOrder ?? true,
        notifyChat: d?.notifyChat ?? true,
        vehicleType: _vehicleType,
        vehicleNumber: _plateCtrl.text.trim().isEmpty
            ? null
            : _plateCtrl.text.trim().toUpperCase(),
        licenseNumber: _licenseCtrl.text.trim().isEmpty
            ? null
            : _licenseCtrl.text.trim(),
        note: _noteCtrl.text.trim(),
      ),
    );
    if (ok && mounted) {
      _vehicleFormDirty = false;
      final updated = widget.state.driver;
      if (updated != null) {
        _hydratedVehicleSignature =
            '${updated.id}|${updated.vehicleType}|${updated.vehicleNumber ?? ''}|${updated.licenseNumber ?? ''}|${updated.note}';
      }
    }
  }

  void _openServerSheet() {
    if (!widget.state.canSwitchServer) return;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _AccountServerConfigSheet(state: widget.state),
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    final state = widget.state;
    final driver = state.driver;
    final fix = state.lastLocationFix;
    final vehicleOptions = _vehicleTypes.contains(_vehicleType)
        ? _vehicleTypes
        : <String>[_vehicleType, ..._vehicleTypes];
    final sharePhone = driver?.sharePhone ?? true;
    final notifyNewOrder = driver?.notifyNewOrder ?? true;
    final notifyChat = driver?.notifyChat ?? true;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
      children: [
        // Profile Header Card (theme-aware avatar container)
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: p.border),
          ),
          child: Row(
            children: [
              Container(
                width: 52,
                height: 52,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: p.isDark ? p.brandSoft : DriverColors.inkLight,
                  border: p.isDark
                      ? Border.all(
                          color: DriverColors.brand.withValues(alpha: 0.45),
                        )
                      : null,
                ),
                child: Text(
                  DriverType.initials(driver?.name ?? 'Driver'),
                  style: TextStyle(
                    fontFamily: DriverType.fontFamily,
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: p.isDark ? DriverColors.brandGlow : Colors.white,
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      driver?.name ?? 'Delivery Partner',
                      style: Theme.of(context).textTheme.titleLarge,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      driver?.storeName ?? 'SelfX Store',
                      style: const TextStyle(
                        fontFamily: DriverType.fontFamily,
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: DriverColors.brand,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      [
                        if (driver?.phone.isNotEmpty == true) driver!.phone,
                        if (driver?.email.isNotEmpty == true) driver!.email,
                      ].join(' · '),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),

        // Vehicle & License Profile Editor
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: p.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Vehicle & License Profile',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 14),
              KeyedSubtree(
                key: const Key('vehicle_type_dropdown'),
                child: DropdownButtonFormField<String>(
                  key: ValueKey('vehicle_type_field_$_vehicleType'),
                  initialValue: _vehicleType,
                  dropdownColor: p.surface,
                  decoration: const InputDecoration(
                    labelText: 'Vehicle Type',
                    prefixIcon: Icon(Icons.two_wheeler_rounded, size: 19),
                  ),
                  items: vehicleOptions
                      .map((t) => DropdownMenuItem(value: t, child: Text(t)))
                      .toList(),
                  onChanged: (v) {
                    if (v != null) {
                      setState(() {
                        _vehicleType = v;
                        _vehicleFormDirty = true;
                      });
                    }
                  },
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                key: const Key('vehicle_plate_input'),
                controller: _plateCtrl,
                onChanged: (_) => _vehicleFormDirty = true,
                textCapitalization: TextCapitalization.characters,
                decoration: const InputDecoration(
                  labelText: 'Plate / Registration Number',
                  hintText: 'KA-01-AB-1234',
                  prefixIcon: Icon(Icons.confirmation_number_outlined, size: 19),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                key: const Key('license_number_input'),
                controller: _licenseCtrl,
                onChanged: (_) => _vehicleFormDirty = true,
                decoration: const InputDecoration(
                  labelText: 'Driving License Number',
                  hintText: 'DL-0420110149646',
                  prefixIcon: Icon(Icons.badge_outlined, size: 19),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                key: const Key('dispatch_note_input'),
                controller: _noteCtrl,
                onChanged: (_) => _vehicleFormDirty = true,
                maxLines: 2,
                decoration: const InputDecoration(
                  labelText: 'Dispatch Note',
                  hintText: 'e.g. Equipped with insulated cold-chain bag',
                  prefixIcon: Icon(Icons.note_alt_outlined, size: 19),
                ),
              ),
              const SizedBox(height: 14),
              FilledButton.icon(
                key: const Key('save_driver_settings_btn'),
                onPressed: state.isSavingSettings ? null : _saveSettings,
                icon: state.isSavingSettings
                    ? const SizedBox(
                        width: 17,
                        height: 17,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.save_rounded, size: 18),
                label: const Text('Save Vehicle & Preferences'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),

        // Notifications & App Toggles
        Material(
          color: p.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: BorderSide(color: p.border),
          ),
          clipBehavior: Clip.antiAlias,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Column(
              children: [
                SwitchListTile(
                  key: const Key('toggle_share_phone'),
                  value: sharePhone,
                  onChanged: (v) => state.updateAlertPreference(sharePhone: v),
                  title: const Text('Share Phone with Customer'),
                  subtitle: const Text(
                    'Allow customer call button during live delivery',
                  ),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  key: const Key('toggle_notify_order'),
                  value: notifyNewOrder,
                  onChanged: (v) =>
                      state.updateAlertPreference(notifyNewOrder: v),
                  title: const Text('New Order Offer Alerts'),
                  subtitle: const Text(
                    'Pop 30-second countdown overlay when offers arrive',
                  ),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  key: const Key('toggle_notify_chat'),
                  value: notifyChat,
                  onChanged: (v) => state.updateAlertPreference(notifyChat: v),
                  title: const Text('Customer Chat Alerts'),
                  subtitle: const Text(
                    'Alert when customer sends delivery instructions',
                  ),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  key: const Key('toggle_sound'),
                  value: state.soundEnabled,
                  onChanged: state.setSoundEnabled,
                  title: const Text('Alert Sound'),
                  subtitle: const Text(
                    'Play audio chime when new delivery offers arrive',
                  ),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  key: const Key('toggle_vibration'),
                  value: state.vibrationEnabled,
                  onChanged: state.setVibrationEnabled,
                  title: const Text('Vibration & Haptics'),
                  subtitle: const Text(
                    'Tactile vibration on incoming offers and slide confirmations',
                  ),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  key: const Key('toggle_dark_mode'),
                  value: state.darkMode,
                  onChanged: state.setDarkMode,
                  title: const Text('Dark Mode (Night Riding)'),
                  subtitle: const Text('Low-glare dark interface for night shifts'),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),

        // Live GPS & Offline Queue Diagnostics Card
        Container(
          key: const Key('gps_diagnostics_card'),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: p.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    Icons.gps_fixed_rounded,
                    size: 18,
                    color: state.lastSyncOnline
                        ? DriverColors.mintBorder
                        : DriverColors.amberBorder,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Live GPS & Offline Queue Diagnostics',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              GpsSourceStatusChip(
                key: const Key('account_gps_source_chip'),
                gpsSource: state.gpsSource,
                hardwareDeviceActive: state.hardwareDeviceActive,
                hardwareLastPingAt: state.hardwareLastPingAt,
                showSubtitle: true,
              ),
              const SizedBox(height: 10),
              _DiagRow(
                label: 'GPS Source',
                value: state.gpsSourceLabel,
              ),
              if (state.hardwareLastPingAt != null)
                _DiagRow(
                  label: 'Hardware Last Ping',
                  value: DriverType.shortTimeFromDate(state.hardwareLastPingAt),
                ),
              _DiagRow(
                label: 'GPS Coordinates',
                value: fix != null
                    ? '${fix.lat.toStringAsFixed(4)}, ${fix.lng.toStringAsFixed(4)}'
                    : (driver?.driverLat != null
                        ? '${driver!.driverLat!.toStringAsFixed(4)}, ${driver.driverLng!.toStringAsFixed(4)}'
                        : 'Awaiting GPS fix'),
              ),
              _DiagRow(
                label: 'GPS Heartbeats Sent',
                value: '${state.heartbeatCount}',
              ),
              _DiagRow(
                label: 'Queued Offline Actions',
                value: '${state.queuedActionsCount}',
                highlight: state.queuedActionsCount > 0,
              ),
              _DiagRow(
                label: 'Server Endpoint',
                value: state.serverBaseUrl,
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      key: const Key('send_gps_ping_btn'),
                      onPressed: () => state.sendLocationHeartbeatNow(),
                      icon: const Icon(Icons.my_location_rounded, size: 17),
                      label: const Text('GPS Ping'),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton.icon(
                      key: const Key('flush_offline_queue_btn'),
                      onPressed: state.queuedActionsCount == 0 ||
                              state.isFlushingQueue
                          ? null
                          : () => state.flushOfflineQueue(),
                      icon: const Icon(Icons.cloud_sync_outlined, size: 17),
                      label: Text(
                        state.isFlushingQueue
                            ? 'Syncing...'
                            : 'Flush (${state.queuedActionsCount})',
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),

        // Server Config (Debug / ALLOW_SERVER_SWITCH only — F-07) & Sign Out
        if (state.canSwitchServer) ...[
          OutlinedButton.icon(
            key: const Key('account_server_config_btn'),
            onPressed: _openServerSheet,
            icon: const Icon(Icons.dns_outlined, size: 18),
            label: const Text('Configure Server URL & Store Slug'),
          ),
          const SizedBox(height: 10),
        ],
        OutlinedButton.icon(
          key: const Key('driver_logout_btn'),
          onPressed: () => state.logout(),
          style: OutlinedButton.styleFrom(
            foregroundColor: DriverColors.danger,
            side: BorderSide(color: DriverColors.danger.withValues(alpha: 0.45)),
          ),
          icon: const Icon(Icons.logout_rounded, size: 18),
          label: const Text('Sign Out of Driver App'),
        ),
      ],
    );
  }
}

class _DiagRow extends StatelessWidget {
  const _DiagRow({
    required this.label,
    required this.value,
    this.highlight = false,
  });

  final String label;
  final String value;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Text(label, style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.right,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: DriverType.tabular(
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
                color: highlight ? DriverColors.amberBorder : p.ink,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Stateful Server Configuration modal with proper TextEditingController disposal (F-53)
/// and release-safe HTTPS & logout-before-switch enforcement (F-07).
class _AccountServerConfigSheet extends StatefulWidget {
  const _AccountServerConfigSheet({required this.state});

  final DriverState state;

  @override
  State<_AccountServerConfigSheet> createState() =>
      _AccountServerConfigSheetState();
}

class _AccountServerConfigSheetState extends State<_AccountServerConfigSheet> {
  late final TextEditingController _urlCtrl;
  late final TextEditingController _slugCtrl;
  String? _validationError;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _urlCtrl = TextEditingController(text: widget.state.serverBaseUrl);
    _slugCtrl = TextEditingController(text: widget.state.storeSlug);
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    _slugCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final err = DriverState.validateServerUrl(
      _urlCtrl.text,
      requireHttps: widget.state.requireHttpsServerUrl,
    );
    if (err != null) {
      setState(() => _validationError = err);
      return;
    }
    setState(() {
      _validationError = null;
      _saving = true;
    });
    final ok = await widget.state.updateServerConfig(
      baseUrl: _urlCtrl.text,
      storeSlug: _slugCtrl.text,
    );
    if (!mounted) return;
    setState(() => _saving = false);
    if (ok) {
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
        decoration: BoxDecoration(
          color: p.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
          border: Border(top: BorderSide(color: p.border)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Server Configuration',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 6),
            Text(
              'Changing servers signs out your active session and clears local credentials before connecting.',
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: 12),
            TextField(
              key: const Key('account_server_url_input'),
              controller: _urlCtrl,
              enabled: !_saving,
              keyboardType: TextInputType.url,
              decoration: const InputDecoration(
                labelText: 'API Base URL',
                hintText: 'https://retail.sirixo.com',
                prefixIcon: Icon(Icons.dns_rounded, size: 18),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const Key('account_store_slug_input'),
              controller: _slugCtrl,
              enabled: !_saving,
              decoration: const InputDecoration(
                labelText: 'Store Slug',
                prefixIcon: Icon(Icons.storefront_rounded, size: 18),
              ),
            ),
            if (_validationError != null) ...[
              const SizedBox(height: 8),
              Text(
                _validationError!,
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: p.dangerInk,
                ),
              ),
            ],
            const SizedBox(height: 16),
            FilledButton(
              key: const Key('account_save_server_btn'),
              onPressed: _saving ? null : _submit,
              child: Text(_saving ? 'Updating...' : 'Save Server URL'),
            ),
          ],
        ),
      ),
    );
  }
}
