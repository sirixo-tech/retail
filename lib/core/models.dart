import 'dart:convert';

/// Parses server timestamps, treating offset-less DB strings (such as
/// `2026-12-19 08:15:00` or `2026-12-19T08:15:00`) as UTC before converting
/// to device local time so IST and other non-UTC zones never drift by +5h30m.
DateTime? parseServerDateTime(dynamic raw) {
  if (raw == null) return null;
  if (raw is DateTime) {
    return raw.isUtc ? raw.toLocal() : raw;
  }
  final str = raw.toString().trim();
  if (str.isEmpty) return null;
  final normalized = str.contains(' ') && !str.contains('T')
      ? str.replaceFirst(' ', 'T')
      : str;
  // Date-only values (YYYY-MM-DD) remain calendar dates without TZ shift.
  if (RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(normalized)) {
    return DateTime.tryParse(normalized);
  }
  final hasExplicitOffset =
      RegExp(r'(?:Z|[+-]\d{2}:?\d{2})$', caseSensitive: false)
          .hasMatch(normalized);
  final iso = hasExplicitOffset ? normalized : '${normalized}Z';
  return DateTime.tryParse(iso)?.toLocal();
}

double? _asDouble(dynamic v) {
  if (v == null) return null;
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v.trim());
  return null;
}

int _asInt(dynamic v, [int fallback = 0]) {
  if (v == null) return fallback;
  if (v is int) return v;
  if (v is num) return v.round();
  if (v is String) return int.tryParse(v.trim()) ?? fallback;
  return fallback;
}

int? _asNullableInt(dynamic v) {
  if (v == null) return null;
  if (v is int) return v;
  if (v is num) return v.round();
  if (v is String) {
    final trimmed = v.trim();
    if (trimmed.isEmpty) return null;
    return int.tryParse(trimmed) ?? double.tryParse(trimmed)?.round();
  }
  return null;
}

bool _asBool(dynamic v, [bool fallback = false]) {
  if (v == null) return fallback;
  if (v is bool) return v;
  if (v is num) return v != 0;
  if (v is String) {
    final lower = v.trim().toLowerCase();
    if (lower == 'true' || lower == '1' || lower == 'yes') return true;
    if (lower == 'false' || lower == '0' || lower == 'no') return false;
  }
  return fallback;
}

String _asString(dynamic v, [String fallback = '']) {
  if (v == null) return fallback;
  return v.toString();
}

String? _asNullableString(dynamic v) {
  if (v == null) return null;
  final s = v.toString().trim();
  return s.isEmpty ? null : s;
}

Map<String, dynamic> _asMap(dynamic v) {
  if (v is Map<String, dynamic>) return v;
  if (v is Map) return v.map((k, val) => MapEntry(k.toString(), val));
  return const <String, dynamic>{};
}

List<dynamic> _asList(dynamic v) {
  if (v is List) return v;
  return const <dynamic>[];
}

/// Strictly 2 login methods for Delivery Partners: Mobile + OTP and Email + Password.
class DriverPortalAuthConfig {
  const DriverPortalAuthConfig({
    this.emailPassword = true,
    this.mobileOtp = true,
    this.storeSlug,
  });

  final bool emailPassword;
  final bool mobileOtp;
  final String? storeSlug;

  bool get anyEnabled => emailPassword || mobileOtp;
  bool get bothEnabled => emailPassword && mobileOtp;

  factory DriverPortalAuthConfig.fromJson(
    Map<String, dynamic> json, {
    String? storeSlug,
  }) {
    final portalAuth = _asMap(json['portal_auth']);
    final driver = portalAuth.containsKey('driver')
        ? _asMap(portalAuth['driver'])
        : _asMap(json['driver']);
    if (driver.isEmpty && json.containsKey('email_password')) {
      return DriverPortalAuthConfig(
        emailPassword: _asBool(json['email_password'], true),
        mobileOtp: _asBool(json['mobile_otp'], true),
        storeSlug: storeSlug,
      );
    }
    return DriverPortalAuthConfig(
      emailPassword: _asBool(driver['email_password'], true),
      mobileOtp: _asBool(driver['mobile_otp'], true),
      storeSlug: storeSlug,
    );
  }
}

/// Runtime Google Maps configuration from Super Admin (`GET /api/v1/public/maps`).
class MapsConfig {
  const MapsConfig({
    this.apiKey,
    this.enabled = false,
    this.placesEnabled = false,
    this.directionsEnabled = false,
  });

  final String? apiKey;
  final bool enabled;
  final bool placesEnabled;
  final bool directionsEnabled;

  bool get hasValidKey => enabled && apiKey != null && apiKey!.trim().isNotEmpty;

  factory MapsConfig.fromJson(Map<String, dynamic> json) {
    final key = _asNullableString(json['api_key']);
    final hasKey = key != null && key.isNotEmpty;
    final enabled = json.containsKey('enabled') ? _asBool(json['enabled'], hasKey) : hasKey;
    return MapsConfig(
      apiKey: key,
      enabled: enabled && hasKey,
      placesEnabled: _asBool(json['places_enabled'], enabled && hasKey),
      directionsEnabled: _asBool(json['directions_enabled'], enabled && hasKey),
    );
  }
}

class OtpRequestResult {
  const OtpRequestResult({
    required this.sent,
    required this.portal,
    required this.channel,
    required this.maskedIdentifier,
    this.devOtp,
  });

  final bool sent;
  final String portal;
  final String channel;
  final String maskedIdentifier;
  final String? devOtp;

  factory OtpRequestResult.fromJson(Map<String, dynamic> json) {
    return OtpRequestResult(
      sent: _asBool(json['sent'], true),
      portal: _asString(json['portal'], 'driver'),
      channel: _asString(json['channel'], 'sms'),
      maskedIdentifier: _asString(json['masked_identifier']),
      devOtp: _asNullableString(json['dev_otp']),
    );
  }
}

class DriverAuthResult {
  const DriverAuthResult({
    required this.token,
    this.staffId,
    this.tenantId,
    this.name,
    this.email,
    this.phone,
  });

  final String token;
  final String? staffId;
  final String? tenantId;
  final String? name;
  final String? email;
  final String? phone;

  factory DriverAuthResult.fromJson(Map<String, dynamic> json) {
    final account = _asMap(json['account']);
    final token = _asString(json['driver_token']).isNotEmpty
        ? _asString(json['driver_token'])
        : _asString(json['token']);
    return DriverAuthResult(
      token: token,
      staffId: _asNullableString(json['staff_id'] ?? account['profile_id']),
      tenantId: _asNullableString(json['tenant_id'] ?? account['tenant_id']),
      name: _asNullableString(json['name'] ?? account['name']),
      email: _asNullableString(json['email'] ?? account['email']),
      phone: _asNullableString(json['phone'] ?? account['phone']),
    );
  }
}

/// Returns true when the server reports hardware GPS tracker telemetry as primary.
/// Supports both `hardware_primary` and backend `FleetTelemetryProcessor` value `hardware_gps`.
bool isHardwareGpsSource(String source) {
  final normalized = source.trim().toLowerCase();
  return normalized == 'hardware_primary' || normalized == 'hardware_gps';
}

class DriverProfile {
  const DriverProfile({
    required this.id,
    required this.userId,
    required this.name,
    this.phone = '',
    this.email = '',
    this.vehicle = 'Motorcycle',
    this.vehicleType = 'Motorcycle',
    this.vehicleNumber,
    this.licenseNumber,
    this.isOnline = true,
    this.driverLat,
    this.driverLng,
    this.sharePhone = true,
    this.notifyNewOrder = true,
    this.notifyChat = true,
    this.note = '',
    this.storeName = 'Store',
    this.storeAddress = '',
    this.storeCity = '',
    this.storeLat,
    this.storeLng,
    this.storeHasCoordinates = false,
    this.gpsSource = 'phone_primary',
    this.hardwareDeviceActive = false,
    this.hardwareLastPingAt,
    this.hasGpsTelemetry = false,
  });

  final String id;
  final String userId;
  final String name;
  final String phone;
  final String email;
  final String vehicle;
  final String vehicleType;
  final String? vehicleNumber;
  final String? licenseNumber;
  final bool isOnline;
  final double? driverLat;
  final double? driverLng;
  final bool sharePhone;
  final bool notifyNewOrder;
  final bool notifyChat;
  final String note;
  final String storeName;
  final String storeAddress;
  final String storeCity;
  final double? storeLat;
  final double? storeLng;
  final bool storeHasCoordinates;
  final String gpsSource;
  final bool hardwareDeviceActive;
  final DateTime? hardwareLastPingAt;
  final bool hasGpsTelemetry;

  bool get isHardwareGpsPrimary =>
      hardwareDeviceActive && isHardwareGpsSource(gpsSource);

  DriverProfile copyWith({
    String? name,
    String? phone,
    String? email,
    String? vehicle,
    String? vehicleType,
    String? vehicleNumber,
    String? licenseNumber,
    bool? isOnline,
    double? driverLat,
    double? driverLng,
    bool? sharePhone,
    bool? notifyNewOrder,
    bool? notifyChat,
    String? note,
    String? storeName,
    String? storeAddress,
    String? storeCity,
    double? storeLat,
    double? storeLng,
    bool? storeHasCoordinates,
    String? gpsSource,
    bool? hardwareDeviceActive,
    DateTime? hardwareLastPingAt,
    bool? hasGpsTelemetry,
  }) {
    return DriverProfile(
      id: id,
      userId: userId,
      name: name ?? this.name,
      phone: phone ?? this.phone,
      email: email ?? this.email,
      vehicle: vehicle ?? this.vehicle,
      vehicleType: vehicleType ?? this.vehicleType,
      vehicleNumber: vehicleNumber ?? this.vehicleNumber,
      licenseNumber: licenseNumber ?? this.licenseNumber,
      isOnline: isOnline ?? this.isOnline,
      driverLat: driverLat ?? this.driverLat,
      driverLng: driverLng ?? this.driverLng,
      sharePhone: sharePhone ?? this.sharePhone,
      notifyNewOrder: notifyNewOrder ?? this.notifyNewOrder,
      notifyChat: notifyChat ?? this.notifyChat,
      note: note ?? this.note,
      storeName: storeName ?? this.storeName,
      storeAddress: storeAddress ?? this.storeAddress,
      storeCity: storeCity ?? this.storeCity,
      storeLat: storeLat ?? this.storeLat,
      storeLng: storeLng ?? this.storeLng,
      storeHasCoordinates: storeHasCoordinates ?? this.storeHasCoordinates,
      gpsSource: gpsSource ?? this.gpsSource,
      hardwareDeviceActive: hardwareDeviceActive ?? this.hardwareDeviceActive,
      hardwareLastPingAt: hardwareLastPingAt ?? this.hardwareLastPingAt,
      hasGpsTelemetry: hasGpsTelemetry ??
          (this.hasGpsTelemetry ||
              gpsSource != null ||
              hardwareDeviceActive != null ||
              hardwareLastPingAt != null),
    );
  }

  factory DriverProfile.fromJson(Map<String, dynamic> json) {
    final vType = _asString(json['vehicle_type'], _asString(json['vehicle'], 'Motorcycle'));
    final sLat = _asDouble(json['store_lat']);
    final sLng = _asDouble(json['store_lng']);
    final gpsMap = _asMap(json['gps']);
    final hasGps = json.containsKey('gps_source') ||
        json.containsKey('hardware_device_active') ||
        json.containsKey('hardware_last_ping_at') ||
        gpsMap.isNotEmpty;
    return DriverProfile(
      id: _asString(json['id']),
      userId: _asString(json['user_id']),
      name: _asString(json['name'], 'Delivery Partner'),
      phone: _asString(json['phone']),
      email: _asString(json['email']),
      vehicle: _asString(json['vehicle'], vType),
      vehicleType: vType,
      vehicleNumber: _asNullableString(json['vehicle_number']),
      licenseNumber: _asNullableString(json['license_number']),
      isOnline: _asBool(json['is_online'], true),
      driverLat: _asDouble(json['driver_lat']),
      driverLng: _asDouble(json['driver_lng']),
      sharePhone: _asBool(json['share_phone'], true),
      notifyNewOrder: _asBool(json['notify_new_order'], true),
      notifyChat: _asBool(json['notify_chat'], true),
      note: _asString(json['note']),
      storeName: _asString(json['store_name'], 'Retail Store'),
      storeAddress: _asString(json['store_address']),
      storeCity: _asString(json['store_city']),
      storeLat: sLat,
      storeLng: sLng,
      storeHasCoordinates: _asBool(json['store_has_coordinates'], sLat != null && sLng != null),
      gpsSource: _asNullableString(json['gps_source'] ?? gpsMap['gps_source']) ??
          'phone_primary',
      hardwareDeviceActive: _asBool(
        json['hardware_device_active'] ?? gpsMap['hardware_device_active'],
        false,
      ),
      hardwareLastPingAt: parseServerDateTime(
        json['hardware_last_ping_at'] ?? gpsMap['hardware_last_ping_at'],
      ),
      hasGpsTelemetry: hasGps,
    );
  }
}

class DriverSettingsPayload {
  const DriverSettingsPayload({
    required this.sharePhone,
    required this.notifyNewOrder,
    required this.notifyChat,
    required this.vehicleType,
    this.vehicleNumber,
    this.licenseNumber,
    this.note = '',
  });

  final bool sharePhone;
  final bool notifyNewOrder;
  final bool notifyChat;
  final String vehicleType;
  final String? vehicleNumber;
  final String? licenseNumber;
  final String note;

  Map<String, dynamic> toJson() => {
        'share_phone': sharePhone,
        'notify_new_order': notifyNewOrder,
        'notify_chat': notifyChat,
        'vehicle': vehicleType,
        'vehicle_type': vehicleType,
        'vehicle_number': vehicleNumber?.trim().toUpperCase(),
        'license_number': licenseNumber?.trim(),
        'note': note.trim(),
      };

  factory DriverSettingsPayload.fromJson(Map<String, dynamic> json) {
    final vType = _asString(json['vehicle_type'], _asString(json['vehicle'], 'Motorcycle'));
    return DriverSettingsPayload(
      sharePhone: _asBool(json['share_phone'], true),
      notifyNewOrder: _asBool(json['notify_new_order'], true),
      notifyChat: _asBool(json['notify_chat'], true),
      vehicleType: vType.isEmpty ? 'Motorcycle' : vType,
      vehicleNumber: _asNullableString(json['vehicle_number']),
      licenseNumber: _asNullableString(json['license_number']),
      note: _asString(json['note']),
    );
  }
}

class DeliveryOrderLine {
  const DeliveryOrderLine({
    required this.name,
    required this.qty,
    required this.unitPricePaise,
    required this.totalPaise,
  });

  final String name;
  final double qty;
  final int unitPricePaise;
  final int totalPaise;

  String get qtyFormatted => qty == qty.roundToDouble() ? qty.round().toString() : qty.toStringAsFixed(1);

  factory DeliveryOrderLine.fromJson(Map<String, dynamic> json) {
    final qty = _asDouble(json['qty']) ?? 1.0;
    final unit = _asInt(json['unit_price_paise']);
    return DeliveryOrderLine(
      name: _asString(json['name'] ?? json['name_snapshot'], 'Item'),
      qty: qty,
      unitPricePaise: unit,
      totalPaise: _asInt(json['total_paise'], (qty * unit).round()),
    );
  }
}

class DeliveryOrder {
  const DeliveryOrder({
    required this.id,
    required this.number,
    required this.status,
    required this.deliveryStatus,
    this.fulfillment = 'delivery',
    this.deliveryStaffId,
    this.deliveryStaffName,
    required this.customerName,
    this.customerPhone = '',
    this.address = '',
    this.city = '',
    this.pincode = '',
    this.landmark,
    this.orderNotes = '',
    this.hasCoordinates = false,
    this.latitude,
    this.longitude,
    this.liveLocationUrl,
    this.storeName = 'Store',
    this.storeAddress = '',
    this.storeLat,
    this.storeLng,
    this.storeHasCoordinates = false,
    required this.totalPaise,
    this.codDuePaise,
    this.giftCardDiscountPaise = 0,
    this.deliveryFeePaise = 0,
    this.earningPaise = 0,
    this.paymentMethod = 'cod',
    this.paymentStatus = 'pending',
    this.distanceKm,
    this.etaMinutes,
    this.deliverByTime,
    this.packingReady = true,
    this.otpRequired = true,
    this.maskedCallingEnabled = false,
    bool? canCallCustomer,
    this.proofPhotoUrl,
    this.failureNote,
    this.itemsCount = 1,
    this.lines = const [],
    this.createdAt = '',
    this.updatedAt = '',
  }) : canCallCustomer =
            canCallCustomer ?? (maskedCallingEnabled || customerPhone != '');

  final String id;
  final String number;
  final String status;
  final String deliveryStatus;
  final String fulfillment;
  final String? deliveryStaffId;
  final String? deliveryStaffName;
  final String customerName;
  final String customerPhone;
  final String address;
  final String city;
  final String pincode;
  final String? landmark;
  final String orderNotes;
  final bool hasCoordinates;
  final double? latitude;
  final double? longitude;
  final String? liveLocationUrl;
  final String storeName;
  final String storeAddress;
  final double? storeLat;
  final double? storeLng;
  final bool storeHasCoordinates;
  final int totalPaise;
  final int? codDuePaise;
  final int giftCardDiscountPaise;
  final int deliveryFeePaise;
  final int earningPaise;
  final String paymentMethod;
  final String paymentStatus;
  final double? distanceKm;
  final int? etaMinutes;
  final String? deliverByTime;
  final bool packingReady;
  final bool otpRequired;
  final bool maskedCallingEnabled;
  final bool canCallCustomer;
  final String? proofPhotoUrl;
  final String? failureNote;
  final double itemsCount;
  final List<DeliveryOrderLine> lines;
  final String createdAt;
  final String updatedAt;

  /// True when calling should be routed through the masked branded calling API
  /// rather than dialing raw customer phone digits directly.
  bool get shouldUseMaskedCalling =>
      maskedCallingEnabled ||
      (canCallCustomer &&
          (customerPhone.isEmpty || customerPhone.contains('*')));

  /// Display text for the customer contact line in execution views.
  String get customerContactDisplay {
    if (shouldUseMaskedCalling) {
      return 'Protected Number · Company Line';
    }
    if (customerPhone.isNotEmpty && !customerPhone.contains('*')) {
      return customerPhone;
    }
    return 'Customer contact via chat';
  }

  /// Exact cash amount to collect on COD deliveries (accounts for partial Gift Card / wallet credit).
  int get cashToCollectPaise => codDuePaise ?? totalPaise;

  /// BOTH `cod` AND `pay_at_store` are cash-on-delivery orders!
  bool get isCod => paymentMethod == 'cod' || paymentMethod == 'pay_at_store';

  bool get isPaid =>
      paymentStatus == 'captured' ||
      paymentStatus == 'paid' ||
      paymentStatus == 'succeeded';

  bool get needsCodCollection => isCod && !isPaid && cashToCollectPaise > 0;

  DateTime? get createdAtDate => parseServerDateTime(createdAt);
  DateTime? get updatedAtDate => parseServerDateTime(updatedAt);

  bool get isFailed => deliveryStatus == 'failed' || status == 'delivery_failed';

  bool get isDelivered => status == 'delivered' || deliveryStatus == 'delivered';

  bool get isAssignedStage =>
      deliveryStatus == 'assigned' ||
      status == 'partner_assigned' ||
      (deliveryStatus == 'unassigned' && status == 'ready');

  bool get isOutForDelivery =>
      deliveryStatus == 'out_for_delivery' || status == 'out_for_delivery';

  bool get isArrived => deliveryStatus == 'arrived' || status == 'arrived';

  /// True while the order has not yet been picked up from the store so
  /// Turn-by-Turn navigation routes the rider to the Store Pickup first.
  bool get shouldNavigateToStore =>
      isAssignedStage &&
      !isOutForDelivery &&
      !isArrived &&
      !isDelivered &&
      !isFailed;

  double? get navigationTargetLat =>
      shouldNavigateToStore ? (storeLat ?? latitude) : latitude;

  double? get navigationTargetLng =>
      shouldNavigateToStore ? (storeLng ?? longitude) : longitude;

  String get navigationTargetAddress => shouldNavigateToStore
      ? (storeAddress.isNotEmpty ? storeAddress : storeName)
      : fullAddress;

  String? get navigationTargetExplicitUrl =>
      shouldNavigateToStore ? null : liveLocationUrl;

  String get navigationButtonLabel =>
      shouldNavigateToStore ? 'Navigate to Store' : 'Navigate to Customer';

  int get stageIndex {
    if (isDelivered) return 3;
    if (isArrived) return 2;
    if (isOutForDelivery) return 1;
    return 0;
  }

  String get fullAddress {
    final parts = [address, city, pincode]
        .map((e) => e.trim())
        .where((e) => e.isNotEmpty)
        .toList();
    return parts.isEmpty ? 'Customer Location' : parts.join(', ');
  }

  String get itemsCountLabel {
    final count = itemsCount == itemsCount.roundToDouble()
        ? itemsCount.round().toString()
        : itemsCount.toStringAsFixed(1);
    return itemsCount == 1 ? '1 item' : '$count items';
  }

  String get statusLabel {
    if (isFailed) return 'Failed';
    if (isDelivered) return 'Delivered';
    if (isArrived) return 'Arrived';
    if (isOutForDelivery) return 'Out for Delivery';
    if (status == 'partner_assigned' || deliveryStatus == 'assigned') {
      return 'Assigned';
    }
    if (status == 'ready') return 'Ready for Pickup';
    return status.replaceAll('_', ' ');
  }

  DeliveryOrder copyWith({
    String? status,
    String? deliveryStatus,
    String? deliveryStaffId,
    String? deliveryStaffName,
    String? paymentStatus,
    bool? packingReady,
    String? proofPhotoUrl,
    String? failureNote,
  }) {
    return DeliveryOrder(
      id: id,
      number: number,
      status: status ?? this.status,
      deliveryStatus: deliveryStatus ?? this.deliveryStatus,
      fulfillment: fulfillment,
      deliveryStaffId: deliveryStaffId ?? this.deliveryStaffId,
      deliveryStaffName: deliveryStaffName ?? this.deliveryStaffName,
      customerName: customerName,
      customerPhone: customerPhone,
      address: address,
      city: city,
      pincode: pincode,
      landmark: landmark,
      orderNotes: orderNotes,
      hasCoordinates: hasCoordinates,
      latitude: latitude,
      longitude: longitude,
      liveLocationUrl: liveLocationUrl,
      storeName: storeName,
      storeAddress: storeAddress,
      storeLat: storeLat,
      storeLng: storeLng,
      storeHasCoordinates: storeHasCoordinates,
      totalPaise: totalPaise,
      codDuePaise: codDuePaise,
      giftCardDiscountPaise: giftCardDiscountPaise,
      deliveryFeePaise: deliveryFeePaise,
      earningPaise: earningPaise,
      paymentMethod: paymentMethod,
      paymentStatus: paymentStatus ?? this.paymentStatus,
      distanceKm: distanceKm,
      etaMinutes: etaMinutes,
      deliverByTime: deliverByTime,
      packingReady: packingReady ?? this.packingReady,
      otpRequired: otpRequired,
      maskedCallingEnabled: maskedCallingEnabled,
      canCallCustomer: canCallCustomer,
      proofPhotoUrl: proofPhotoUrl ?? this.proofPhotoUrl,
      failureNote: failureNote ?? this.failureNote,
      itemsCount: itemsCount,
      lines: lines,
      createdAt: createdAt,
      updatedAt: updatedAt,
    );
  }

  factory DeliveryOrder.fromJson(
    Map<String, dynamic> json, {
    bool defaultMaskedCallingEnabled = false,
  }) {
    final lat = _asDouble(json['latitude']);
    final lng = _asDouble(json['longitude']);
    final sLat = _asDouble(json['store_lat']);
    final sLng = _asDouble(json['store_lng']);
    final parsedLines = _asList(json['lines'])
        .map((e) => DeliveryOrderLine.fromJson(_asMap(e)))
        .toList();
    final fee = _asInt(json['delivery_fee_paise']);
    final rawCodDue = _asNullableInt(json['cod_due_paise']);
    final codDue = rawCodDue != null ? (rawCodDue < 0 ? 0 : rawCodDue) : null;
    final rawGiftCardDiscount =
        _asNullableInt(json['gift_card_discount_paise']) ?? 0;
    final giftCardDiscount = rawGiftCardDiscount < 0 ? 0 : rawGiftCardDiscount;
    final otpReq = json.containsKey('otp_required')
        ? _asBool(json['otp_required'], true)
        : true;
    final phone = _asString(json['customer_phone']);
    final maskedCalling = json.containsKey('masked_calling_enabled')
        ? _asBool(json['masked_calling_enabled'], defaultMaskedCallingEnabled)
        : defaultMaskedCallingEnabled;
    final rawStatus = _asString(json['status'], 'placed');
    final rawDeliveryStatus = _asString(json['delivery_status'], 'unassigned');
    final packingReady = json.containsKey('packing_ready')
        ? _asBool(json['packing_ready'], true)
        : !const {'placed', 'confirmed', 'accepted', 'packing'}
            .contains(rawStatus.toLowerCase());
    final isCallEligibleStage = rawStatus != 'delivered' &&
        rawDeliveryStatus != 'delivered' &&
        rawStatus != 'delivery_failed' &&
        rawDeliveryStatus != 'failed' &&
        rawDeliveryStatus != 'unassigned';
    final canCall = json.containsKey('can_call_customer')
        ? _asBool(json['can_call_customer'], false)
        : (maskedCalling ? isCallEligibleStage : phone.isNotEmpty);
    return DeliveryOrder(
      id: _asString(json['id']),
      number: _asString(json['number']),
      status: rawStatus,
      deliveryStatus: rawDeliveryStatus,
      fulfillment: _asString(json['fulfillment'], 'delivery'),
      deliveryStaffId: _asNullableString(json['delivery_staff_id']),
      deliveryStaffName: _asNullableString(json['delivery_staff_name']),
      customerName: _asString(json['customer_name'], 'Online Customer'),
      customerPhone: phone,
      address: _asString(json['address']),
      city: _asString(json['city']),
      pincode: _asString(json['pincode']),
      landmark: _asNullableString(json['landmark']),
      orderNotes: _asString(json['order_notes']),
      hasCoordinates: _asBool(json['has_coordinates'], lat != null && lng != null),
      latitude: lat,
      longitude: lng,
      liveLocationUrl: _asNullableString(json['live_location_url']),
      storeName: _asString(json['store_name'], 'Store'),
      storeAddress: _asString(json['store_address']),
      storeLat: sLat,
      storeLng: sLng,
      storeHasCoordinates: _asBool(json['store_has_coordinates'], sLat != null && sLng != null),
      totalPaise: _asInt(json['total_paise']),
      codDuePaise: codDue,
      giftCardDiscountPaise: giftCardDiscount,
      deliveryFeePaise: fee,
      earningPaise: _asInt(json['earning_paise'], fee),
      paymentMethod: _asString(json['payment_method'], 'cod').toLowerCase(),
      paymentStatus: _asString(json['payment_status'], 'pending').toLowerCase(),
      distanceKm: _asDouble(json['distance_km']),
      etaMinutes: json['eta_minutes'] != null ? _asInt(json['eta_minutes']) : null,
      deliverByTime: _asNullableString(json['deliver_by_time']),
      packingReady: packingReady,
      otpRequired: otpReq,
      maskedCallingEnabled: maskedCalling,
      canCallCustomer: canCall,
      proofPhotoUrl: _asNullableString(json['proof_photo_url']),
      failureNote: _asNullableString(json['failure_note'] ?? json['proof_note']),
      itemsCount: _asDouble(json['items_count']) ??
          (parsedLines.isEmpty
              ? 1
              : parsedLines.fold<double>(0, (sum, l) => sum + l.qty)),
      lines: parsedLines,
      createdAt: _asString(json['created_at']),
      updatedAt: _asString(json['updated_at']),
    );
  }
}

class MaskedCallResult {
  const MaskedCallResult({
    required this.mode,
    required this.status,
    this.brandCallerId,
    this.virtualNumber,
    this.fallbackPhone,
    this.message = '',
  });

  final String mode;
  final String status;
  final String? brandCallerId;
  final String? virtualNumber;
  final String? fallbackPhone;
  final String message;

  bool get isMaskedBridge => mode == 'masked_bridge';
  bool get isVirtualNumber => mode == 'virtual_number';
  bool get isDirect => mode == 'direct';

  factory MaskedCallResult.fromJson(Map<String, dynamic> json) {
    return MaskedCallResult(
      mode: _asString(json['mode'], 'direct').toLowerCase(),
      status: _asString(json['status'], 'ready').toLowerCase(),
      brandCallerId: _asNullableString(json['brand_caller_id']),
      virtualNumber: _asNullableString(json['virtual_number']),
      fallbackPhone: _asNullableString(json['fallback_phone']),
      message: _asString(json['message']),
    );
  }
}

class DeliveryMessage {
  const DeliveryMessage({
    required this.id,
    required this.sender,
    required this.senderName,
    required this.body,
    required this.createdAt,
  });

  final String id;
  final String sender;
  final String senderName;
  final String body;
  final String createdAt;

  bool get isFromDriver =>
      sender == 'partner' || sender == 'driver' || sender == 'staff';

  DateTime? get createdAtDate => parseServerDateTime(createdAt);

  factory DeliveryMessage.fromJson(Map<String, dynamic> json) {
    return DeliveryMessage(
      id: _asString(json['id']),
      sender: _asString(json['sender'], 'customer'),
      senderName: _asString(json['sender_name'], 'Customer'),
      body: _asString(json['body']),
      createdAt: _asString(json['created_at']),
    );
  }
}

class WeeklyBar {
  const WeeklyBar({
    required this.day,
    required this.date,
    required this.deliveries,
    required this.orderValuePaise,
    required this.earningsPaise,
  });

  final String day;
  final String date;
  final int deliveries;
  final int orderValuePaise;
  final int earningsPaise;

  factory WeeklyBar.fromJson(Map<String, dynamic> json) {
    return WeeklyBar(
      day: _asString(json['day']),
      date: _asString(json['date']),
      deliveries: _asInt(json['deliveries']),
      orderValuePaise: _asInt(json['order_value_paise']),
      earningsPaise: _asInt(json['earnings_paise']),
    );
  }
}

class DriverStatistics {
  const DriverStatistics({
    this.avgEtaMinutes = 0,
    this.totalDeliveries = 0,
    this.failedCount = 0,
    this.deliveredTodayCount = 0,
    this.assignedCount = 0,
    this.onRoadCount = 0,
    this.deliveredOrderValuePaise = 0,
    this.deliveryFeesPaise = 0,
    this.earningsPaise = 0,
    this.activeDays = 0,
    this.totalDistanceKm = 0,
    this.codCashInHandPaise = 0,
    this.codOrdersCount = 0,
    this.prepaidOrdersCount = 0,
    this.onTimeRatePct = 100,
    this.weeklyBars = const [],
  });

  final int avgEtaMinutes;
  final int totalDeliveries;
  final int failedCount;
  final int deliveredTodayCount;
  final int assignedCount;
  final int onRoadCount;
  final int deliveredOrderValuePaise;
  final int deliveryFeesPaise;
  final int earningsPaise;
  final int activeDays;
  final double totalDistanceKm;
  final int codCashInHandPaise;
  final int codOrdersCount;
  final int prepaidOrdersCount;
  final int onTimeRatePct;
  final List<WeeklyBar> weeklyBars;

  factory DriverStatistics.fromJson(Map<String, dynamic> json) {
    final fees = _asInt(json['delivery_fees_paise']);
    final total = _asInt(json['total_deliveries']);
    final failedCount = _asInt(json['failed_count']);
    final computedOnTime = json.containsKey('on_time_rate_pct')
        ? _asInt(json['on_time_rate_pct'], 100)
        : (total + failedCount == 0
            ? 100
            : ((total / (total + failedCount)) * 100).round());
    return DriverStatistics(
      avgEtaMinutes: _asInt(json['avg_eta_minutes']),
      totalDeliveries: total,
      failedCount: failedCount,
      deliveredTodayCount: _asInt(json['delivered_today_count']),
      assignedCount: _asInt(json['assigned_count']),
      onRoadCount: _asInt(json['on_road_count']),
      deliveredOrderValuePaise: _asInt(json['delivered_order_value_paise']),
      deliveryFeesPaise: fees,
      earningsPaise: _asInt(json['earnings_paise'], fees),
      activeDays: _asInt(json['active_days']),
      totalDistanceKm: _asDouble(json['total_distance_km']) ?? 0,
      codCashInHandPaise: _asInt(json['cod_cash_in_hand_paise']),
      codOrdersCount: _asInt(json['cod_orders_count']),
      prepaidOrdersCount: _asInt(json['prepaid_orders_count']),
      onTimeRatePct: computedOnTime.clamp(0, 100),
      weeklyBars: _asList(json['weekly_bars'])
          .map((e) => WeeklyBar.fromJson(_asMap(e)))
          .toList(),
    );
  }
}

class DriverFeed {
  const DriverFeed({
    this.authenticated = true,
    required this.driver,
    this.incomingOffers = const [],
    this.activeOrders = const [],
    this.completedOrders = const [],
    this.failedOrders = const [],
    this.statistics = const DriverStatistics(),
  });

  final bool authenticated;
  final DriverProfile driver;
  final List<DeliveryOrder> incomingOffers;
  final List<DeliveryOrder> activeOrders;
  final List<DeliveryOrder> completedOrders;
  final List<DeliveryOrder> failedOrders;
  final DriverStatistics statistics;

  factory DriverFeed.fromJson(Map<String, dynamic> json) {
    final feedMaskedCalling = _asBool(json['masked_calling_enabled'], false);
    final offers = _asList(json['incoming_offers'])
        .map(
          (e) => DeliveryOrder.fromJson(
            _asMap(e),
            defaultMaskedCallingEnabled: feedMaskedCalling,
          ),
        )
        .toList();
    final rawActive = _asList(json['active_orders'])
        .map(
          (e) => DeliveryOrder.fromJson(
            _asMap(e),
            defaultMaskedCallingEnabled: feedMaskedCalling,
          ),
        )
        .toList();
    final rawCompleted = _asList(json['completed_orders'])
        .map(
          (e) => DeliveryOrder.fromJson(
            _asMap(e),
            defaultMaskedCallingEnabled: feedMaskedCalling,
          ),
        )
        .toList();
    final explicitFailed = _asList(json['failed_orders'])
        .map(
          (e) => DeliveryOrder.fromJson(
            _asMap(e),
            defaultMaskedCallingEnabled: feedMaskedCalling,
          ),
        )
        .toList();

    // Separate failed deliveries cleanly and deduplicate across completed/failed buckets
    // (defends against both newer and legacy servers!).
    final active = <DeliveryOrder>[];
    final failedById = <String, DeliveryOrder>{
      for (final f in explicitFailed) f.id: f,
    };
    for (final order in rawActive) {
      if (order.isFailed) {
        failedById[order.id] = order;
      } else {
        active.add(order);
      }
    }

    final completedById = <String, DeliveryOrder>{};
    for (final order in rawCompleted) {
      if (order.isFailed) {
        failedById.putIfAbsent(order.id, () => order);
      } else if (!failedById.containsKey(order.id)) {
        completedById[order.id] = order;
      }
    }

    return DriverFeed(
      authenticated: _asBool(json['authenticated'], true),
      driver: DriverProfile.fromJson(_asMap(json['driver'])),
      incomingOffers: offers,
      activeOrders: active,
      completedOrders: completedById.values.toList(),
      failedOrders: failedById.values.toList(),
      statistics: DriverStatistics.fromJson(_asMap(json['statistics'])),
    );
  }
}

class LedgerEntry {
  const LedgerEntry({
    required this.id,
    required this.entryType,
    required this.amountPaise,
    this.status = 'posted',
    this.reference = '',
    this.orderId,
    this.notes = '',
    this.createdAt = '',
  });

  final String id;
  final String entryType;
  final int amountPaise;
  final String status;
  final String reference;
  final String? orderId;
  final String notes;
  final String createdAt;

  String get displayLabel {
    switch (entryType) {
      case 'delivery_fee':
        return 'Delivery Fee';
      case 'cod_collected':
        return 'COD Cash Collected';
      case 'cod_remitted':
        return 'COD Remitted to Store';
      case 'payout':
      case 'settlement_payout':
        return 'Earnings Payout';
      case 'bonus':
      case 'incentive':
        return 'Incentive Bonus';
      case 'adjustment':
        return 'Adjustment';
      default:
        return entryType.replaceAll('_', ' ');
    }
  }

  bool get isCredit =>
      entryType == 'delivery_fee' ||
      entryType == 'bonus' ||
      entryType == 'incentive' ||
      entryType == 'cod_remitted';

  bool get isCodLiability => entryType == 'cod_collected';

  DateTime? get createdAtDate => parseServerDateTime(createdAt);

  factory LedgerEntry.fromJson(Map<String, dynamic> json) {
    return LedgerEntry(
      id: _asString(json['id']),
      entryType: _asString(json['entry_type'] ?? json['type'], 'delivery_fee'),
      amountPaise: _asInt(json['amount_paise']),
      status: _asString(json['status'], 'posted'),
      reference: _asString(json['reference']),
      orderId: _asNullableString(json['order_id']),
      notes: _asString(json['notes']),
      createdAt: _asString(json['created_at']),
    );
  }
}

class LedgerSummary {
  const LedgerSummary({
    this.totalEarnedPaise = 0,
    this.deliveryFeesPaise = 0,
    this.codCollectedPaise = 0,
    this.codRemittedPaise = 0,
    this.codCashInHandPaise = 0,
    this.totalPayoutsPaise = 0,
    this.entriesCount = 0,
  });

  final int totalEarnedPaise;
  final int deliveryFeesPaise;
  final int codCollectedPaise;
  final int codRemittedPaise;
  final int codCashInHandPaise;
  final int totalPayoutsPaise;
  final int entriesCount;

  factory LedgerSummary.fromJson(Map<String, dynamic> json) {
    final collected = _asInt(json['cod_collected_paise']);
    final remitted = _asInt(json['cod_remitted_paise']);
    final fees = _asInt(json['delivery_fees_paise']);
    return LedgerSummary(
      totalEarnedPaise: _asInt(json['total_earned_paise'], fees),
      deliveryFeesPaise: fees,
      codCollectedPaise: collected,
      codRemittedPaise: remitted,
      codCashInHandPaise: _asInt(
        json['cod_cash_in_hand_paise'],
        (collected - remitted).clamp(0, 1 << 31),
      ),
      totalPayoutsPaise: _asInt(
        json['total_payouts_paise'] ??
            json['payout_paise'] ??
            json['payouts_paise'],
      ),
      entriesCount: _asInt(json['entries_count']),
    );
  }
}

class LedgerPage {
  const LedgerPage({
    this.items = const [],
    this.summary = const LedgerSummary(),
    this.page = 1,
    this.perPage = 25,
    this.total = 0,
    this.lastPage = 1,
  });

  final List<LedgerEntry> items;
  final LedgerSummary summary;
  final int page;
  final int perPage;
  final int total;
  final int lastPage;

  factory LedgerPage.fromJson(Map<String, dynamic> json) {
    final rawRows = json['rows'] ?? json['entries'] ?? json['items'] ?? json['data'];
    final list = _asList(rawRows)
        .map((e) => LedgerEntry.fromJson(_asMap(e)))
        .toList();
    final meta = _asMap(json['meta']);
    final pagination = _asMap(json['pagination']);
    return LedgerPage(
      items: list,
      summary: LedgerSummary.fromJson(_asMap(json['summary'])),
      page: _asInt(pagination['page'] ?? json['page'] ?? meta['current_page'], 1),
      perPage: _asInt(pagination['per_page'] ?? json['per_page'] ?? meta['per_page'], 25),
      total: _asInt(pagination['total'] ?? json['total'] ?? meta['total'], list.length),
      lastPage: _asInt(
        pagination['total_pages'] ??
            pagination['last_page'] ??
            json['last_page'] ??
            meta['last_page'],
        1,
      ),
    );
  }
}

class FleetTripStop {
  const FleetTripStop({
    required this.id,
    required this.tripId,
    required this.sequence,
    required this.stopType,
    this.orderId,
    this.stockTransferId,
    this.transferNumber,
    this.storeId,
    required this.label,
    this.address = '',
    this.lat,
    this.lng,
    this.loadKg = 0,
    required this.status,
    this.etaAt,
    this.arrivedAt,
    this.completedAt,
    this.delayReason,
    this.podPhotoUrl,
    bool? otpRequired,
    this.deliverByTime,
  }) : otpRequired = otpRequired ?? (stopType == 'customer_order');

  final String id;
  final String tripId;
  final int sequence;
  final String stopType;
  final String? orderId;
  final String? stockTransferId;
  final String? transferNumber;
  final String? storeId;
  final String label;
  final String address;
  final double? lat;
  final double? lng;
  final double loadKg;
  final String status;
  final String? etaAt;
  final String? arrivedAt;
  final String? completedAt;
  final String? delayReason;
  final String? podPhotoUrl;
  final bool otpRequired;
  final String? deliverByTime;

  bool get hasCoordinates => lat != null && lng != null;
  bool get isDone => status == 'completed' || status == 'skipped';
  DateTime? get etaAtDate => parseServerDateTime(etaAt);
  DateTime? get arrivedAtDate => parseServerDateTime(arrivedAt);
  DateTime? get completedAtDate => parseServerDateTime(completedAt);

  String get stopTypeLabel {
    switch (stopType) {
      case 'hub_pickup':
        return 'Warehouse Hub';
      case 'branch_transfer':
        return 'Branch Drop';
      case 'org_indent':
        return 'Org Indent';
      case 'customer_order':
      default:
        return 'Customer Stop';
    }
  }

  FleetTripStop copyWith({
    String? status,
    String? delayReason,
    String? podPhotoUrl,
    String? arrivedAt,
    String? completedAt,
    bool? otpRequired,
    String? deliverByTime,
  }) {
    return FleetTripStop(
      id: id,
      tripId: tripId,
      sequence: sequence,
      stopType: stopType,
      orderId: orderId,
      stockTransferId: stockTransferId,
      transferNumber: transferNumber,
      storeId: storeId,
      label: label,
      address: address,
      lat: lat,
      lng: lng,
      loadKg: loadKg,
      status: status ?? this.status,
      etaAt: etaAt,
      arrivedAt: arrivedAt ?? this.arrivedAt,
      completedAt: completedAt ?? this.completedAt,
      delayReason: delayReason ?? this.delayReason,
      podPhotoUrl: podPhotoUrl ?? this.podPhotoUrl,
      otpRequired: otpRequired ?? this.otpRequired,
      deliverByTime: deliverByTime ?? this.deliverByTime,
    );
  }

  factory FleetTripStop.fromJson(Map<String, dynamic> json) {
    final stopType =
        (_asNullableString(json['stop_type']) ?? 'customer_order').toLowerCase();
    final defaultOtp = stopType == 'customer_order';
    final otpReq = json.containsKey('otp_required')
        ? _asBool(json['otp_required'], defaultOtp)
        : defaultOtp;
    final resolvedLabel = _asNullableString(json['label']) ??
        _asNullableString(json['store_name']) ??
        _asNullableString(json['customer_name']) ??
        (stopType == 'hub_pickup'
            ? 'Source Warehouse Pickup'
            : stopType == 'branch_transfer'
                ? 'Destination Branch Drop'
                : 'Stop');
    return FleetTripStop(
      id: _asString(json['id']),
      tripId: _asString(json['trip_id']),
      sequence: _asInt(json['sequence'], 1),
      stopType: stopType,
      orderId: _asNullableString(json['order_id']),
      stockTransferId: _asNullableString(json['stock_transfer_id']),
      transferNumber: _asNullableString(json['transfer_number']),
      storeId: _asNullableString(json['store_id']),
      label: resolvedLabel,
      address: _asNullableString(json['address']) ??
          _asNullableString(json['store_address']) ??
          '',
      lat: _asDouble(json['lat']) ?? _asDouble(json['latitude']),
      lng: _asDouble(json['lng']) ?? _asDouble(json['longitude']),
      loadKg: _asDouble(json['load_kg']) ?? 0,
      status: (_asNullableString(json['status']) ?? 'pending').toLowerCase(),
      etaAt: _asNullableString(json['eta_at']),
      arrivedAt: _asNullableString(json['arrived_at']),
      completedAt: _asNullableString(json['completed_at']),
      delayReason: _asNullableString(json['delay_reason']),
      podPhotoUrl: _asNullableString(json['pod_photo_url']),
      otpRequired: otpReq,
      deliverByTime: _asNullableString(json['deliver_by_time']),
    );
  }
}

class FleetTrip {
  const FleetTrip({
    required this.id,
    required this.tripNumber,
    required this.tripKind,
    required this.status,
    this.vehicleName,
    this.vehicleNumber,
    this.originStoreName,
    this.stockTransferId,
    this.transferNumber,
    this.totalLoadKg = 0,
    this.totalDistanceKm = 0,
    this.remainingDistanceKm = 0,
    this.plannedStartAt,
    this.startedAt,
    this.etaAt,
    this.completedAt,
    this.routePolyline,
    this.notes,
    this.stops = const [],
    this.gpsSource = 'phone_primary',
    this.hardwareDeviceActive = false,
    this.hardwareLastPingAt,
    this.deliverByTime,
  });

  final String id;
  final String tripNumber;
  final String tripKind;
  final String status;
  final String? vehicleName;
  final String? vehicleNumber;
  final String? originStoreName;
  final String? stockTransferId;
  final String? transferNumber;
  final double totalLoadKg;
  final double totalDistanceKm;
  final double remainingDistanceKm;
  final String? plannedStartAt;
  final String? startedAt;
  final String? etaAt;
  final String? completedAt;
  final String? routePolyline;
  final String? notes;
  final List<FleetTripStop> stops;
  final String gpsSource;
  final bool hardwareDeviceActive;
  final DateTime? hardwareLastPingAt;
  final String? deliverByTime;

  bool get isActive =>
      status == 'planned' ||
      status == 'in_transit' ||
      status == 'delayed' ||
      status == 'on_hold';

  bool get isHardwareGpsPrimary =>
      hardwareDeviceActive && isHardwareGpsSource(gpsSource);

  String get effectiveOriginName {
    if (originStoreName != null && originStoreName!.trim().isNotEmpty) {
      return originStoreName!.trim();
    }
    for (final stop in stops) {
      if (stop.stopType == 'hub_pickup' && stop.label.trim().isNotEmpty) {
        return stop.label.trim();
      }
    }
    return 'Dispatch Hub';
  }

  String? get effectiveDeliverByTime {
    if (deliverByTime != null && deliverByTime!.trim().isNotEmpty) {
      return deliverByTime!.trim();
    }
    for (final stop in stops) {
      if (stop.deliverByTime != null && stop.deliverByTime!.trim().isNotEmpty) {
        return stop.deliverByTime!.trim();
      }
    }
    return null;
  }

  int get completedStopsCount => stops.where((s) => s.isDone).length;

  String get tripKindLabel {
    switch (tripKind) {
      case 'branch_replenishment':
        return 'Branch Replenishment';
      case 'mixed':
        return 'Mixed Fleet Run';
      case 'customer_delivery':
      default:
        return 'Customer Multi-Drop';
    }
  }

  FleetTrip copyWith({
    String? status,
    List<FleetTripStop>? stops,
    double? remainingDistanceKm,
    String? gpsSource,
    bool? hardwareDeviceActive,
    DateTime? hardwareLastPingAt,
    String? deliverByTime,
  }) {
    return FleetTrip(
      id: id,
      tripNumber: tripNumber,
      tripKind: tripKind,
      status: status ?? this.status,
      vehicleName: vehicleName,
      vehicleNumber: vehicleNumber,
      originStoreName: originStoreName,
      stockTransferId: stockTransferId,
      transferNumber: transferNumber,
      totalLoadKg: totalLoadKg,
      totalDistanceKm: totalDistanceKm,
      remainingDistanceKm: remainingDistanceKm ?? this.remainingDistanceKm,
      plannedStartAt: plannedStartAt,
      startedAt: startedAt,
      etaAt: etaAt,
      completedAt: completedAt,
      routePolyline: routePolyline,
      notes: notes,
      stops: stops ?? this.stops,
      gpsSource: gpsSource ?? this.gpsSource,
      hardwareDeviceActive: hardwareDeviceActive ?? this.hardwareDeviceActive,
      hardwareLastPingAt: hardwareLastPingAt ?? this.hardwareLastPingAt,
      deliverByTime: deliverByTime ?? this.deliverByTime,
    );
  }

  factory FleetTrip.fromJson(Map<String, dynamic> json) {
    final vehicle = _asMap(json['vehicle']);
    final originStore = _asMap(json['origin_store']);
    final gpsMap = _asMap(json['gps']);
    final stopsList = _asList(json['stops'])
        .map((e) => FleetTripStop.fromJson(_asMap(e)))
        .toList()
      ..sort((a, b) => a.sequence.compareTo(b.sequence));
    String? stopTransferId;
    String? stopTransferNumber;
    for (final stop in stopsList) {
      stopTransferId ??= stop.stockTransferId;
      stopTransferNumber ??= stop.transferNumber;
    }
    return FleetTrip(
      id: _asString(json['id']),
      tripNumber: _asNullableString(json['trip_number']) ?? 'TRP',
      tripKind:
          (_asNullableString(json['trip_kind']) ?? 'customer_delivery').toLowerCase(),
      status: (_asNullableString(json['status']) ?? 'planned').toLowerCase(),
      vehicleName: _asNullableString(json['vehicle_name'] ?? vehicle['name'] ?? vehicle['label']),
      vehicleNumber: _asNullableString(json['vehicle_number'] ?? vehicle['plate_number'] ?? vehicle['registration_number']),
      originStoreName: _asNullableString(json['origin_store_name'] ?? originStore['name']),
      stockTransferId:
          _asNullableString(json['stock_transfer_id'] ?? json['transfer_id']) ??
              stopTransferId,
      transferNumber:
          _asNullableString(json['transfer_number']) ?? stopTransferNumber,
      totalLoadKg: _asDouble(json['total_load_kg']) ?? 0,
      totalDistanceKm: _asDouble(json['total_distance_km']) ?? 0,
      remainingDistanceKm: _asDouble(json['remaining_distance_km']) ?? 0,
      plannedStartAt: _asNullableString(json['planned_start_at']),
      startedAt: _asNullableString(json['started_at']),
      etaAt: _asNullableString(json['eta_at']),
      completedAt: _asNullableString(json['completed_at']),
      routePolyline: _asNullableString(json['route_polyline']),
      notes: _asNullableString(json['notes']),
      stops: stopsList,
      gpsSource: _asNullableString(
            json['gps_source'] ?? vehicle['gps_source'] ?? gpsMap['gps_source'],
          ) ??
          'phone_primary',
      hardwareDeviceActive: _asBool(
        json['hardware_device_active'] ??
            vehicle['hardware_device_active'] ??
            gpsMap['hardware_device_active'],
        false,
      ),
      hardwareLastPingAt: parseServerDateTime(
        json['hardware_last_ping_at'] ??
            vehicle['hardware_last_ping_at'] ??
            gpsMap['hardware_last_ping_at'],
      ),
      deliverByTime: _asNullableString(json['deliver_by_time']),
    );
  }
}

class FleetStopUpdateResult {
  const FleetStopUpdateResult({
    required this.stop,
    this.trip,
  });

  final FleetTripStop stop;
  final FleetTrip? trip;
}

class RoutePoint {
  const RoutePoint({required this.lat, required this.lng});

  final double lat;
  final double lng;

  Map<String, dynamic> toJson() => {'lat': lat, 'lng': lng};
}

class DirectionsLeg {
  const DirectionsLeg({
    required this.distanceKm,
    required this.durationMinutes,
    this.startAddress = '',
    this.endAddress = '',
  });

  final double distanceKm;
  final int durationMinutes;
  final String startAddress;
  final String endAddress;

  factory DirectionsLeg.fromJson(Map<String, dynamic> json) {
    final durSec = _asInt(json['duration_sec'] ?? json['duration_seconds']);
    final durMin = json.containsKey('duration_minutes')
        ? _asInt(json['duration_minutes'])
        : (durSec > 0 ? (durSec / 60).ceil() : 0);
    return DirectionsLeg(
      distanceKm: _asDouble(json['distance_km']) ?? 0,
      durationMinutes: durMin,
      startAddress: _asString(json['start_address']),
      endAddress: _asString(json['end_address']),
    );
  }
}

class DirectionsResult {
  const DirectionsResult({
    this.polyline = '',
    this.points = const [],
    this.totalDistanceKm = 0,
    this.totalDurationMinutes = 0,
    this.legs = const [],
    this.source = 'google_directions',
  });

  final String polyline;
  final List<RoutePoint> points;
  final double totalDistanceKm;
  final int totalDurationMinutes;
  final List<DirectionsLeg> legs;
  final String source;

  factory DirectionsResult.fromJson(Map<String, dynamic> json) {
    final encoded = _asString(json['polyline']);
    final decoded = encoded.isNotEmpty ? decodeGooglePolyline(encoded) : <RoutePoint>[];
    final legs = _asList(json['legs'])
        .map((e) => DirectionsLeg.fromJson(_asMap(e)))
        .toList();
    final totalMin = json.containsKey('total_duration_minutes')
        ? _asInt(json['total_duration_minutes'])
        : legs.fold<int>(0, (sum, l) => sum + l.durationMinutes);
    return DirectionsResult(
      polyline: encoded,
      points: decoded,
      totalDistanceKm: _asDouble(json['total_distance_km']) ?? 0,
      totalDurationMinutes: totalMin,
      legs: legs,
      source: _asString(json['source'], 'google_directions'),
    );
  }
}

/// Pure-Dart Google Encoded Polyline Algorithm decoder.
List<RoutePoint> decodeGooglePolyline(String encoded) {
  final points = <RoutePoint>[];
  int index = 0;
  final len = encoded.length;
  int lat = 0;
  int lng = 0;

  while (index < len) {
    int shift = 0;
    int result = 0;
    int b;
    do {
      if (index >= len) break;
      b = encoded.codeUnitAt(index++) - 63;
      result |= (b & 0x1F) << shift;
      shift += 5;
    } while (b >= 0x20);
    final dLat = (result & 1) != 0 ? ~(result >> 1) : (result >> 1);
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= len) break;
      b = encoded.codeUnitAt(index++) - 63;
      result |= (b & 0x1F) << shift;
      shift += 5;
    } while (b >= 0x20);
    final dLng = (result & 1) != 0 ? ~(result >> 1) : (result >> 1);
    lng += dLng;

    points.add(RoutePoint(lat: lat / 1e5, lng: lng / 1e5));
  }
  return points;
}

/// Persistent offline action queued when connectivity drops.
class QueuedAction {
  const QueuedAction({
    required this.id,
    required this.kind,
    required this.payload,
    required this.createdAt,
    this.retryCount = 0,
  });

  /// Supported kinds: `location`, `order_status`, `fleet_stop_status`
  final String id;
  final String kind;
  final Map<String, dynamic> payload;
  final String createdAt;
  final int retryCount;

  QueuedAction incrementRetry() => QueuedAction(
        id: id,
        kind: kind,
        payload: payload,
        createdAt: createdAt,
        retryCount: retryCount + 1,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'kind': kind,
        'payload': payload,
        'created_at': createdAt,
        'retry_count': retryCount,
      };

  String encode() => jsonEncode(toJson());

  factory QueuedAction.fromJson(Map<String, dynamic> json) {
    return QueuedAction(
      id: _asString(json['id']),
      kind: _asString(json['kind']),
      payload: _asMap(json['payload']),
      createdAt: _asString(json['created_at']),
      retryCount: _asInt(json['retry_count']),
    );
  }
}
