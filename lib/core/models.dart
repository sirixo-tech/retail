import 'formatters.dart';

int? _asInt(dynamic v) {
  if (v == null) return null;
  if (v is int) return v;
  if (v is num) return v.round();
  if (v is String) return int.tryParse(v.trim()) ?? double.tryParse(v.trim())?.round();
  return null;
}

double? _asDouble(dynamic v) {
  if (v == null) return null;
  if (v is double) return v;
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v.trim());
  return null;
}

bool _asBool(dynamic v, {bool fallback = false}) {
  if (v == null) return fallback;
  if (v is bool) return v;
  if (v is num) return v != 0;
  if (v is String) {
    final s = v.trim().toLowerCase();
    if (s == 'true' || s == '1' || s == 'yes') return true;
    if (s == 'false' || s == '0' || s == 'no') return false;
  }
  return fallback;
}

String? _asStr(dynamic v) {
  if (v == null) return null;
  final s = v.toString().trim();
  return s.isEmpty ? null : s;
}

List<String> _asStringList(dynamic v) {
  if (v is List) {
    return v.map((e) => e?.toString().trim() ?? '').where((e) => e.isNotEmpty).toList();
  }
  if (v is String && v.trim().isNotEmpty) {
    return v
        .split(',')
        .map((e) => e.trim())
        .where((e) => e.isNotEmpty)
        .toList();
  }
  return const [];
}

Map<String, dynamic> _asMap(dynamic v) {
  if (v is Map<String, dynamic>) return v;
  if (v is Map) return Map<String, dynamic>.from(v);
  return const {};
}

String? _format24hClock(String? raw) {
  if (raw == null) return null;
  final trimmed = raw.trim();
  final match = RegExp(r'^(\d{1,2}):(\d{2})').firstMatch(trimmed);
  if (match == null) return null;
  final hour = int.tryParse(match.group(1)!);
  final minute = int.tryParse(match.group(2)!);
  if (hour == null || minute == null || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  final period = hour >= 12 ? 'PM' : 'AM';
  final h12 = hour % 12 == 0 ? 12 : hour % 12;
  final mStr = minute.toString().padLeft(2, '0');
  return '$h12:$mStr $period';
}

String? _formatHoursRange(String? open, String? close) {
  final o = _format24hClock(open);
  final c = _format24hClock(close);
  if (o == null || c == null) return null;
  return '$o – $c';
}

bool isUpiDeepLinkUrl(String? raw) {
  if (raw == null) return false;
  final lower = raw.trim().toLowerCase();
  return lower.startsWith('upi://') ||
      lower.startsWith('tez://') ||
      lower.startsWith('gpay://') ||
      lower.startsWith('phonepe://') ||
      lower.startsWith('paytmmp://') ||
      lower.startsWith('credpay://') ||
      lower.startsWith('bhim://') ||
      lower.startsWith('intent://');
}

String? _formatShelfLife(Map<String, dynamic> json, Map<String, dynamic> details) {
  final direct = _asStr(json['shelf_life']) ?? _asStr(details['shelf_life']);
  if (direct != null) return direct;
  final val = _asInt(json['shelf_life_value']) ?? _asInt(details['shelf_life_value']);
  final rawUnit = _asStr(json['shelf_life_unit']) ?? _asStr(details['shelf_life_unit']);
  if (val == null || val <= 0) return null;
  if (rawUnit == null || rawUnit.isEmpty) {
    return val == 1 ? '1 day' : '$val days';
  }
  final lower = rawUnit.toLowerCase();
  if (val == 1 && lower.endsWith('s') && lower.length > 2) {
    return '$val ${rawUnit.substring(0, rawUnit.length - 1)}';
  }
  if (val > 1 &&
      (lower == 'day' || lower == 'week' || lower == 'month' || lower == 'year')) {
    return '$val ${rawUnit}s';
  }
  return '$val $rawUnit';
}

String? _formatNutritionalInfo(dynamic v) {
  if (v == null) return null;
  if (v is String) {
    final s = v.trim();
    return s.isEmpty ? null : s;
  }
  if (v is Map) {
    final parts = <String>[];
    v.forEach((key, val) {
      final k = key?.toString().trim() ?? '';
      final sVal = val?.toString().trim() ?? '';
      if (k.isNotEmpty && sVal.isNotEmpty) {
        parts.add('$k: $sVal');
      }
    });
    return parts.isEmpty ? null : parts.join(' · ');
  }
  if (v is List) {
    final parts = v
        .map((e) => e?.toString().trim() ?? '')
        .where((e) => e.isNotEmpty)
        .toList();
    return parts.isEmpty ? null : parts.join(', ');
  }
  return null;
}

/// Resolves merchant-uploaded relative media paths (e.g. `/api/v1/public/asset/storage/...`)
/// cleanly against the configured API [baseUrl], stripping any trailing `/api/v1` suffix.
String? resolveMediaUrl(String? raw, String? baseUrl) {
  if (raw == null) return null;
  final cleaned = raw.trim();
  if (cleaned.isEmpty) return null;
  if (cleaned.startsWith('http://') ||
      cleaned.startsWith('https://') ||
      cleaned.startsWith('data:')) {
    return cleaned;
  }
  if (baseUrl == null || baseUrl.trim().isEmpty) return cleaned;
  var origin = baseUrl.trim();
  while (origin.endsWith('/')) {
    origin = origin.substring(0, origin.length - 1);
  }
  if (origin.endsWith('/api/v1')) {
    origin = origin.substring(0, origin.length - 7);
  } else if (origin.endsWith('/api')) {
    origin = origin.substring(0, origin.length - 4);
  }
  while (origin.endsWith('/')) {
    origin = origin.substring(0, origin.length - 1);
  }
  if (cleaned.startsWith('/')) {
    return '$origin$cleaned';
  }
  return '$origin/$cleaned';
}

/// Groups flat sibling [ProductItem] rows sharing a non-empty `variantGroupId`
/// into a single product card with populated `variants` (identical to Web Storefront).
List<ProductItem> groupProductVariants(List<ProductItem> rawItems) {
  if (rawItems.isEmpty) return const [];

  final grouped = <String, List<ProductItem>>{};
  final order = <Object>[];

  for (final item in rawItems) {
    final gid = item.variantGroupId?.trim();
    if (gid != null && gid.isNotEmpty) {
      if (!grouped.containsKey(gid)) {
        grouped[gid] = <ProductItem>[];
        order.add(gid);
      }
      grouped[gid]!.add(item);
    } else {
      order.add(item);
    }
  }

  final result = <ProductItem>[];
  for (final token in order) {
    if (token is ProductItem) {
      result.add(token);
      continue;
    }
    final siblings = grouped[token as String]!;
    if (siblings.length == 1) {
      result.add(siblings.first);
      continue;
    }
    final primary = siblings.firstWhere(
      (s) => s.inStock,
      orElse: () => siblings.first,
    );
    final options = siblings.map((s) {
      final label = (s.variantLabel != null && s.variantLabel!.trim().isNotEmpty)
          ? s.variantLabel!.trim()
          : (s.unitShort != null && s.unitShort!.trim().isNotEmpty)
              ? s.unitShort!.trim()
              : s.name;
      return ProductVariantOption(
        itemId: s.id,
        label: label,
        sellingPricePaise: s.sellingPricePaise,
        mrpPaise: s.mrpPaise,
        inStock: s.inStock,
        isAvailable: s.isAvailable,
        onHand: s.onHand,
        trackStock: s.trackStock,
        unitShort: s.unitShort,
        imageUrl: s.imageUrl,
        gallery: s.allImages,
      );
    }).toList();

    result.add(
      primary.copyWith(
        name: primary.variantParentName ?? primary.name,
        variants: options,
      ),
    );
  }
  return result;
}

class GoogleAuthConfig {
  const GoogleAuthConfig({
    this.enabledForCustomers = false,
    this.appleEnabledForCustomers = false,
    this.oneTapEnabled = false,
    this.webClientId,
    this.androidClientId,
    this.iosClientId,
  });

  final bool enabledForCustomers;
  final bool appleEnabledForCustomers;
  final bool oneTapEnabled;
  final String? webClientId;
  final String? androidClientId;
  final String? iosClientId;

  bool isAvailableForPlatform({
    required bool isWeb,
    required bool isAndroid,
    required bool isIOS,
  }) {
    if (!enabledForCustomers) return false;
    if (isWeb) return webClientId != null && webClientId!.isNotEmpty;
    if (isIOS) {
      return (iosClientId != null && iosClientId!.isNotEmpty) ||
          (webClientId != null && webClientId!.isNotEmpty);
    }
    if (isAndroid) {
      return (androidClientId != null && androidClientId!.isNotEmpty) ||
          (webClientId != null && webClientId!.isNotEmpty);
    }
    return webClientId != null && webClientId!.isNotEmpty;
  }

  /// App Store Guideline 4.8: on iOS, Sign in with Apple must be offered
  /// whenever Google Sign-In OR Apple Sign-In is enabled.
  bool shouldShowAppleSignIn({required bool isWeb, required bool isIOS}) {
    if (isWeb || !isIOS) return false;
    return appleEnabledForCustomers ||
        isAvailableForPlatform(isWeb: false, isAndroid: false, isIOS: true);
  }

  factory GoogleAuthConfig.fromJson(Map<String, dynamic> json) {
    final webId = _asStr(json['web_client_id']);
    final androidId = _asStr(json['android_client_id']);
    final iosId = _asStr(json['ios_client_id']);
    final enabled = _asBool(
      json['enabled_for_customers'] ?? json['enable_customers'],
      fallback: false,
    );
    final appleEnabled = _asBool(
      json['apple_login_enabled'] ??
          json['apple_enabled_for_customers'] ??
          json['enable_apple'] ??
          json['apple_sign_in_enabled'],
      fallback: false,
    );
    return GoogleAuthConfig(
      enabledForCustomers: enabled,
      appleEnabledForCustomers: appleEnabled,
      oneTapEnabled: enabled && _asBool(json['one_tap_enabled'], fallback: false),
      webClientId: webId,
      androidClientId: androidId,
      iosClientId: iosId,
    );
  }
}

/// Platform & shopper visual appearance configuration (`user_app_appearance`).
/// Defaults strictly preserve the present Classic + Inter look until changed
/// in Super Admin (`/public/auth/methods` & `/public/brand`) or toggled locally
/// by the shopper when `allowUserOverride == true`.
class AppAppearanceConfig {
  const AppAppearanceConfig({
    this.uiStyle = 'classic',
    this.fontPreset = 'inter',
    this.allowUserOverride = true,
  });

  static const AppAppearanceConfig classicDefault = AppAppearanceConfig();

  static const Set<String> validUiStyles = {'classic', 'liquid_glass'};
  static const Set<String> validFontPresets = {
    'inter',
    'plus_jakarta',
    'dm_sans',
    'sf_pro_system',
  };

  final String uiStyle;
  final String fontPreset;
  final bool allowUserOverride;

  bool get isLiquidGlass => uiStyle == 'liquid_glass';

  AppAppearanceConfig copyWith({
    String? uiStyle,
    String? fontPreset,
    bool? allowUserOverride,
  }) {
    return AppAppearanceConfig(
      uiStyle: uiStyle ?? this.uiStyle,
      fontPreset: fontPreset ?? this.fontPreset,
      allowUserOverride: allowUserOverride ?? this.allowUserOverride,
    );
  }

  factory AppAppearanceConfig.fromJson(Map<String, dynamic> json) {
    final rawStyle = (_asStr(json['ui_style']) ?? 'classic').toLowerCase();
    final uiStyle = validUiStyles.contains(rawStyle) ? rawStyle : 'classic';
    final rawFont = (_asStr(json['font_preset']) ?? 'inter').toLowerCase();
    final fontPreset =
        validFontPresets.contains(rawFont) ? rawFont : 'inter';
    final allowOverride = _asBool(
      json['allow_user_override'],
      fallback: true,
    );
    return AppAppearanceConfig(
      uiStyle: uiStyle,
      fontPreset: fontPreset,
      allowUserOverride: allowOverride,
    );
  }

  Map<String, dynamic> toJson() => {
        'ui_style': uiStyle,
        'font_preset': fontPreset,
        'allow_user_override': allowUserOverride,
      };

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other is AppAppearanceConfig &&
            other.uiStyle == uiStyle &&
            other.fontPreset == fontPreset &&
            other.allowUserOverride == allowUserOverride);
  }

  @override
  int get hashCode => Object.hash(uiStyle, fontPreset, allowUserOverride);
}

/// Public platform brand & appearance payload (`GET /api/v1/public/brand`).
class PublicBrandConfig {
  const PublicBrandConfig({
    this.brandName,
    this.logoUrl,
    this.primaryColorHex,
    this.userAppAppearance = AppAppearanceConfig.classicDefault,
  });

  final String? brandName;
  final String? logoUrl;
  final String? primaryColorHex;
  final AppAppearanceConfig userAppAppearance;

  factory PublicBrandConfig.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final rawAppearance = _asMap(json['user_app_appearance']);
    return PublicBrandConfig(
      brandName: _asStr(json['brand_name']) ??
          _asStr(json['name']) ??
          _asStr(json['platform_name']),
      logoUrl: resolveMediaUrl(_asStr(json['logo_url']), baseUrl),
      primaryColorHex:
          _asStr(json['primary_color']) ?? _asStr(json['accent_color']),
      userAppAppearance: rawAppearance.isEmpty
          ? AppAppearanceConfig.classicDefault
          : AppAppearanceConfig.fromJson(rawAppearance),
    );
  }
}

/// Shopper-specific auth availability (`GET /api/v1/public/shopper/auth/config`).
class ShopperAuthConfig {
  const ShopperAuthConfig({
    this.smsOtpEnabled = true,
    this.phoneOtp = true,
    this.emailLoginEnabled = true,
    this.googleLoginEnabled = false,
    this.appleLoginEnabled = false,
    this.appleClientId,
  });

  final bool smsOtpEnabled;
  final bool phoneOtp;
  final bool emailLoginEnabled;
  final bool googleLoginEnabled;
  final bool appleLoginEnabled;
  final String? appleClientId;

  factory ShopperAuthConfig.fromJson(Map<String, dynamic> json) {
    final phoneOtp = _asBool(json['phone_otp'], fallback: true);
    return ShopperAuthConfig(
      smsOtpEnabled: _asBool(json['sms_otp_enabled'], fallback: phoneOtp),
      phoneOtp: phoneOtp,
      emailLoginEnabled: _asBool(
        json['email_login_enabled'] ?? json['email_password'],
        fallback: true,
      ),
      googleLoginEnabled:
          _asBool(json['google_login_enabled'], fallback: false),
      appleLoginEnabled: _asBool(json['apple_login_enabled'], fallback: false),
      appleClientId: _asStr(json['apple_client_id']),
    );
  }
}

/// Result returned from `POST /api/v1/public/shopper/otp/request`.
class OtpRequestResult {
  const OtpRequestResult({
    this.devOtp,
    this.isFirebaseMode = false,
    this.status = 'sent',
    this.firebaseConfig,
  });

  final String? devOtp;
  final bool isFirebaseMode;
  final String status;
  final Map<String, dynamic>? firebaseConfig;

  factory OtpRequestResult.fromJson(Map<String, dynamic> json) {
    final status = (_asStr(json['status']) ?? 'sent').toLowerCase();
    final fbMap = _asMap(json['firebase']);
    final isFirebase =
        status == 'firebase' || _asBool(fbMap['active'], fallback: false);
    return OtpRequestResult(
      devOtp: _asStr(json['debug_otp']) ?? _asStr(json['otp']),
      isFirebaseMode: isFirebase,
      status: status,
      firebaseConfig: fbMap.isEmpty ? null : fbMap,
    );
  }
}

/// Store-level public automatic promotion (`GET /api/v1/public/stores/{slug}/promotions`).
class StorePromotion {
  const StorePromotion({
    required this.id,
    required this.name,
    this.description,
    this.promoType = 'discount',
    this.autoApplied = true,
    this.buyScope = 'all',
    this.buyTargetIds = const [],
    this.minCartPaise = 0,
    this.maxDiscountPaise,
    this.discountType,
    this.discountAmountPaise,
  });

  final String id;
  final String name;
  final String? description;
  final String promoType;
  final bool autoApplied;
  final String buyScope;
  final List<String> buyTargetIds;
  final int minCartPaise;
  final int? maxDiscountPaise;
  final String? discountType;
  final int? discountAmountPaise;

  bool appliesToItem(String itemId) {
    if (buyScope == 'all' || buyScope == 'cart' || buyTargetIds.isEmpty) {
      return true;
    }
    return buyTargetIds.contains(itemId);
  }

  factory StorePromotion.fromJson(Map<String, dynamic> json) {
    return StorePromotion(
      id: _asStr(json['id']) ?? 'promo',
      name: _asStr(json['name']) ?? 'Special Offer',
      description: _asStr(json['description']),
      promoType: _asStr(json['promo_type']) ?? 'discount',
      autoApplied: _asBool(json['auto_applied'], fallback: true),
      buyScope: (_asStr(json['buy_scope']) ?? 'all').toLowerCase(),
      buyTargetIds: _asStringList(json['buy_target_ids']),
      minCartPaise: _asInt(json['min_cart_paise']) ?? 0,
      maxDiscountPaise: _asInt(json['max_discount_paise']),
      discountType: _asStr(json['discount_type']),
      discountAmountPaise: _asInt(json['discount_amount_paise']),
    );
  }
}

/// Platform-wide login, registration & appearance toggles configured by Super Admin
/// (`GET /api/v1/public/auth/methods`). Defaults fail-open so offline startup
/// never leaves the login screen blank.
class PublicAuthMethods {
  const PublicAuthMethods({
    this.emailPassword = true,
    this.phoneOtp = true,
    this.smsOtpEnabled = true,
    this.firebasePhoneAuthEnabled = false,
    this.allowRegistration = true,
    this.requireEmailVerification = false,
    this.requireAdminApproval = false,
    this.userAppAppearance = AppAppearanceConfig.classicDefault,
  });

  final bool emailPassword;
  final bool phoneOtp;
  final bool smsOtpEnabled;
  final bool firebasePhoneAuthEnabled;
  final bool allowRegistration;
  final bool requireEmailVerification;
  final bool requireAdminApproval;
  final AppAppearanceConfig userAppAppearance;

  factory PublicAuthMethods.fromJson(Map<String, dynamic> json) {
    final phoneOtp = _asBool(json['phone_otp'], fallback: true);
    final rawAppearance = _asMap(json['user_app_appearance']);
    return PublicAuthMethods(
      emailPassword: _asBool(json['email_password'], fallback: true),
      phoneOtp: phoneOtp,
      smsOtpEnabled: _asBool(
        json['sms_otp_enabled'] ?? json['sms_gateway_active'],
        fallback: phoneOtp,
      ),
      firebasePhoneAuthEnabled: _asBool(
        json['firebase_phone_auth_enabled'],
        fallback: false,
      ),
      allowRegistration: _asBool(
        json['allow_registration'] ?? json['allow_self_registration'],
        fallback: true,
      ),
      requireEmailVerification: _asBool(
        json['require_email_verification'],
        fallback: false,
      ),
      requireAdminApproval: _asBool(
        json['require_admin_approval'],
        fallback: false,
      ),
      userAppAppearance: rawAppearance.isEmpty
          ? AppAppearanceConfig.classicDefault
          : AppAppearanceConfig.fromJson(rawAppearance),
    );
  }
}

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

  factory MapsConfig.fromJson(Map<String, dynamic> json) {
    final key = _asStr(json['api_key']) ?? _asStr(json['key']);
    final enabled = _asBool(json['enabled'], fallback: key != null && key.isNotEmpty);
    return MapsConfig(
      apiKey: key,
      enabled: enabled && key != null && key.isNotEmpty,
      placesEnabled: _asBool(json['places_enabled'], fallback: enabled),
      directionsEnabled: _asBool(json['directions_enabled'], fallback: enabled),
    );
  }
}

class PlacePrediction {
  const PlacePrediction({
    required this.placeId,
    required this.description,
    this.mainText,
    this.secondaryText,
    this.lat,
    this.lng,
  });

  final String placeId;
  final String description;
  final String? mainText;
  final String? secondaryText;
  final double? lat;
  final double? lng;

  factory PlacePrediction.fromJson(Map<String, dynamic> json) {
    final structured = _asMap(json['structured_formatting']);
    final desc = _asStr(json['description']) ??
        _asStr(json['display_name']) ??
        _asStr(json['label']) ??
        '';
    return PlacePrediction(
      placeId: _asStr(json['place_id']) ?? _asStr(json['id']) ?? desc,
      description: desc,
      mainText: _asStr(json['main_text']) ?? _asStr(structured['main_text']) ?? desc,
      secondaryText: _asStr(json['secondary_text']) ?? _asStr(structured['secondary_text']),
      lat: _asDouble(json['lat']) ?? _asDouble(json['latitude']),
      lng: _asDouble(json['lng']) ?? _asDouble(json['longitude']),
    );
  }
}

class PlaceDetailsResult {
  const PlaceDetailsResult({
    required this.formattedAddress,
    this.line1,
    this.city,
    this.state,
    this.pincode,
    this.lat,
    this.lng,
  });

  final String formattedAddress;
  final String? line1;
  final String? city;
  final String? state;
  final String? pincode;
  final double? lat;
  final double? lng;

  factory PlaceDetailsResult.fromJson(Map<String, dynamic> json) {
    final formatted = _asStr(json['formatted_address']) ??
        _asStr(json['display_name']) ??
        _asStr(json['address']) ??
        '';
    return PlaceDetailsResult(
      formattedAddress: formatted,
      line1: _asStr(json['line1']) ?? _asStr(json['street']) ?? formatted,
      city: _asStr(json['city']) ?? _asStr(json['locality']),
      state: _asStr(json['state']),
      pincode: _asStr(json['pincode']) ?? _asStr(json['postal_code']),
      lat: _asDouble(json['lat']) ?? _asDouble(json['latitude']),
      lng: _asDouble(json['lng']) ?? _asDouble(json['longitude']),
    );
  }
}

class BuyAgainEntry {
  const BuyAgainEntry({
    required this.item,
    required this.storeSlug,
    required this.storeName,
    this.orderCount = 1,
    this.lastOrderedAt,
  });

  final ProductItem item;
  final String storeSlug;
  final String storeName;
  final int orderCount;
  final String? lastOrderedAt;
}

class Shopper {
  const Shopper({
    required this.id,
    required this.name,
    this.email,
    this.phone,
    this.avatarUrl,
    this.deletionPending = false,
    this.deletionScheduledFor,
  });

  final String id;
  final String name;
  final String? email;
  final String? phone;
  final String? avatarUrl;
  final bool deletionPending;
  final String? deletionScheduledFor;

  factory Shopper.fromJson(Map<String, dynamic> json, {String? baseUrl}) {
    final deletion = _asMap(json['deletion_request']);
    return Shopper(
      id: _asStr(json['id']) ?? _asStr(json['shopper_id']) ?? 'shopper',
      name: _asStr(json['name']) ?? 'Shopper',
      email: _asStr(json['email']),
      phone: _asStr(json['phone']) ?? _asStr(json['phone_e164']),
      avatarUrl: resolveMediaUrl(_asStr(json['avatar_url']), baseUrl),
      deletionPending: _asBool(json['deletion_pending']) ||
          _asBool(deletion['pending']) ||
          _asStr(deletion['status']) == 'pending',
      deletionScheduledFor: _asStr(json['deletion_scheduled_for']) ??
          _asStr(deletion['scheduled_for']),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'email': email,
        'phone': phone,
        'avatar_url': avatarUrl,
        'deletion_pending': deletionPending,
        'deletion_scheduled_for': deletionScheduledFor,
      };

  Shopper copyWith({
    String? name,
    String? email,
    String? phone,
    String? avatarUrl,
    bool? deletionPending,
    String? deletionScheduledFor,
  }) {
    return Shopper(
      id: id,
      name: name ?? this.name,
      email: email ?? this.email,
      phone: phone ?? this.phone,
      avatarUrl: avatarUrl ?? this.avatarUrl,
      deletionPending: deletionPending ?? this.deletionPending,
      deletionScheduledFor: deletionScheduledFor ?? this.deletionScheduledFor,
    );
  }
}

class ShopperAddress {
  const ShopperAddress({
    required this.id,
    required this.label,
    required this.line1,
    required this.city,
    required this.pincode,
    this.recipientName,
    this.phone,
    this.line2,
    this.landmark,
    this.state,
    this.lat,
    this.lng,
    this.isDefault = false,
  });

  final String id;
  final String label;
  final String? recipientName;
  final String? phone;
  final String line1;
  final String? line2;
  final String? landmark;
  final String city;
  final String? state;
  final String pincode;
  final double? lat;
  final double? lng;
  final bool isDefault;

  String get shortTitle => '$label · ${line1.isNotEmpty ? line1 : city}';

  String get shortSummary => line1.isNotEmpty ? line1 : city;

  String get fullAddress => formattedLine;

  String get formattedLine {
    final parts = [
      line1,
      if (line2 != null && line2!.isNotEmpty) line2!,
      if (landmark != null && landmark!.isNotEmpty) 'Near $landmark',
      city,
      if (pincode.isNotEmpty) pincode,
    ];
    return parts.join(', ');
  }

  factory ShopperAddress.fromJson(Map<String, dynamic> json) {
    return ShopperAddress(
      id: _asStr(json['id']) ?? 'addr_${DateTime.now().millisecondsSinceEpoch}',
      label: _asStr(json['label']) ?? 'Home',
      recipientName: _asStr(json['recipient_name']) ?? _asStr(json['name']),
      phone: _asStr(json['phone']),
      line1: _asStr(json['line1']) ?? _asStr(json['address_line']) ?? _asStr(json['street']) ?? '',
      line2: _asStr(json['line2']),
      landmark: _asStr(json['landmark']),
      city: _asStr(json['city']) ?? '',
      state: _asStr(json['state']),
      pincode: _asStr(json['pincode']) ?? _asStr(json['postal_code']) ?? '',
      lat: _asDouble(json['lat']) ?? _asDouble(json['latitude']),
      lng: _asDouble(json['lng']) ?? _asDouble(json['longitude']),
      isDefault: _asBool(json['is_default']),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'label': label,
        'recipient_name': recipientName,
        'phone': phone,
        'line1': line1,
        'line2': line2,
        'landmark': landmark,
        'city': city,
        'state': state,
        'pincode': pincode,
        'lat': lat,
        'lng': lng,
        'latitude': lat,
        'longitude': lng,
        'is_default': isDefault,
      };

  ShopperAddress copyWith({
    String? id,
    String? label,
    String? recipientName,
    String? phone,
    String? line1,
    String? line2,
    String? landmark,
    String? city,
    String? state,
    String? pincode,
    double? lat,
    double? lng,
    bool? isDefault,
  }) {
    return ShopperAddress(
      id: id ?? this.id,
      label: label ?? this.label,
      recipientName: recipientName ?? this.recipientName,
      phone: phone ?? this.phone,
      line1: line1 ?? this.line1,
      line2: line2 ?? this.line2,
      landmark: landmark ?? this.landmark,
      city: city ?? this.city,
      state: state ?? this.state,
      pincode: pincode ?? this.pincode,
      lat: lat ?? this.lat,
      lng: lng ?? this.lng,
      isDefault: isDefault ?? this.isDefault,
    );
  }
}

class MarketplaceStore {
  const MarketplaceStore({
    required this.id,
    required this.name,
    required this.slug,
    this.tenantId,
    this.rawSlug,
    this.category = 'Store',
    this.city,
    this.addressLine,
    this.pincode,
    this.logoUrl,
    this.bannerUrl,
    this.accentColorHex,
    this.isOpen = true,
    this.openStatusLabel,
    this.nextOpenLabel,
    this.hoursLabel,
    this.closedMessage,
    this.allowScheduledOrdersWhenClosed = false,
    this.distanceKm,
    this.etaMinutes,
    this.deliveryPromiseLabel,
    this.deliveryPromiseBadge,
    this.rating,
    this.itemsCount = 0,
    this.activeGateways = const ['cod'],
    this.showLiveMap = true,
    this.lat,
    this.lng,
    this.deliveryFeePaise = 0,
    this.freeDeliveryAbovePaise,
  });

  final String id;
  final String? tenantId;
  final String name;
  final String slug;
  final String? rawSlug;
  final String category;
  final String? city;
  final String? addressLine;
  final String? pincode;
  final String? logoUrl;
  final String? bannerUrl;
  final String? accentColorHex;
  final bool isOpen;
  final String? openStatusLabel;
  final String? nextOpenLabel;
  final String? hoursLabel;
  final String? closedMessage;
  final bool allowScheduledOrdersWhenClosed;
  final double? distanceKm;
  final int? etaMinutes;
  final String? deliveryPromiseLabel;
  final String? deliveryPromiseBadge;
  final double? rating;
  final int itemsCount;
  final List<String> activeGateways;
  final bool showLiveMap;
  final double? lat;
  final double? lng;
  final int deliveryFeePaise;
  final int? freeDeliveryAbovePaise;

  factory MarketplaceStore.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final slug = _asStr(json['public_slug']) ??
        _asStr(json['slug']) ??
        _asStr(json['raw_public_slug']) ??
        'store';
    final rawGateways = _asStringList(
      json['active_payment_gateways'] ?? json['active_gateways'],
    );
    final promise = _asMap(json['delivery_promise']);
    final promiseMode = (_asStr(promise['mode']) ??
            _asStr(promise['delivery_promise_mode']))
        ?.toLowerCase();
    final parsedEtaMinutes = promiseMode == 'days'
        ? null
        : (_asInt(promise['eta_minutes']) ??
            _asInt(promise['max_minutes']) ??
            _asInt(json['eta_minutes']) ??
            _asInt(json['delivery_eta_minutes']));
    final parsedPromiseLabel = _asStr(promise['summary_label']) ??
        _asStr(promise['estimated_delivery_label']) ??
        _asStr(promise['label']) ??
        _asStr(json['delivery_promise_label']) ??
        _asStr(json['eta_label']);
    final parsedPromiseBadge = _asStr(promise['badge_label']) ??
        _asStr(json['delivery_promise_badge']);
    final availability = _asMap(json['availability']);
    final onlineSettings = _asMap(json['online_store_settings'] ?? json['online_store']);
    final parsedIsOpen = _asBool(
      json['is_open'] ??
          json['open_now'] ??
          availability['open_now'] ??
          availability['is_open'],
      fallback: true,
    );
    final parsedNextOpenLabel = _asStr(json['next_open_label']) ??
        _asStr(availability['next_open_label']);
    final parsedHoursLabel = _asStr(json['hours_label']) ??
        _asStr(availability['hours_label']) ??
        _formatHoursRange(
          _asStr(json['open']) ?? _asStr(availability['open']),
          _asStr(json['close']) ?? _asStr(availability['close']),
        );
    final parsedClosedMessage = _asStr(json['closed_message']) ??
        _asStr(availability['closed_message']);
    final parsedAllowScheduled = _asBool(
      json['allow_scheduled_orders_when_closed'] ??
          availability['allow_scheduled_orders_when_closed'] ??
          onlineSettings['allow_scheduled_orders_when_closed'],
      fallback: false,
    );
    return MarketplaceStore(
      id: _asStr(json['id']) ?? slug,
      tenantId: _asStr(json['tenant_id']),
      name: _asStr(json['name']) ?? 'Local Store',
      slug: slug,
      rawSlug: _asStr(json['raw_public_slug']) ?? slug,
      category: _asStr(json['category']) ??
          _asStr(json['business_type']) ??
          _asStr(json['store_category']) ??
          'Store',
      city: _asStr(json['city']),
      addressLine: _asStr(json['address_line']) ?? _asStr(json['address']),
      pincode: _asStr(json['pincode']),
      logoUrl: resolveMediaUrl(
        _asStr(json['logo_url']) ?? _asStr(json['logo']),
        baseUrl,
      ),
      bannerUrl: resolveMediaUrl(
        _asStr(json['banner_url']) ?? _asStr(json['cover_url']),
        baseUrl,
      ),
      accentColorHex: _asStr(json['accent_color']) ??
          _asStr(json['primary_color']) ??
          _asStr(json['brand_color']),
      isOpen: parsedIsOpen,
      openStatusLabel: _asStr(json['open_status_label']) ?? parsedNextOpenLabel,
      nextOpenLabel: parsedNextOpenLabel,
      hoursLabel: parsedHoursLabel,
      closedMessage: parsedClosedMessage,
      allowScheduledOrdersWhenClosed: parsedAllowScheduled,
      distanceKm: _asDouble(json['distance_km']) ?? _asDouble(json['distance']),
      etaMinutes: parsedEtaMinutes,
      deliveryPromiseLabel: parsedPromiseLabel,
      deliveryPromiseBadge: parsedPromiseBadge,
      rating: _asDouble(json['rating']),
      itemsCount: _asInt(json['items_count']) ?? _asInt(json['product_count']) ?? 0,
      activeGateways: rawGateways.isEmpty ? const ['cod'] : rawGateways,
      showLiveMap: _asBool(
        json['show_tracking_live_map'] ?? json['show_live_map'],
        fallback: true,
      ),
      lat: _asDouble(json['lat']) ?? _asDouble(json['latitude']),
      lng: _asDouble(json['lng']) ?? _asDouble(json['longitude']),
      deliveryFeePaise: _asInt(json['delivery_fee_paise']) ?? 0,
      freeDeliveryAbovePaise: _asInt(json['free_delivery_above_paise']),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'tenant_id': tenantId,
        'name': name,
        'public_slug': slug,
        'raw_public_slug': rawSlug,
        'category': category,
        'city': city,
        'address_line': addressLine,
        'pincode': pincode,
        'logo_url': logoUrl,
        'banner_url': bannerUrl,
        'accent_color': accentColorHex,
        'is_open': isOpen,
        'open_status_label': openStatusLabel,
        'next_open_label': nextOpenLabel,
        'hours_label': hoursLabel,
        'closed_message': closedMessage,
        'allow_scheduled_orders_when_closed': allowScheduledOrdersWhenClosed,
        'distance_km': distanceKm,
        'eta_minutes': etaMinutes,
        'delivery_promise_label': deliveryPromiseLabel,
        'delivery_promise_badge': deliveryPromiseBadge,
        'rating': rating,
        'items_count': itemsCount,
        'active_payment_gateways': activeGateways,
        'show_tracking_live_map': showLiveMap,
        'lat': lat,
        'lng': lng,
        'delivery_fee_paise': deliveryFeePaise,
        'free_delivery_above_paise': freeDeliveryAbovePaise,
      };
}

typedef StoreSummary = MarketplaceStore;

class StoreBanner {
  const StoreBanner({
    required this.id,
    required this.title,
    this.subtitle,
    this.ctaText,
    this.ctaHref,
    this.imageUrl,
    this.badgeText,
    this.bgColorHex,
    this.textColorHex,
    this.enabled = true,
  });

  final String id;
  final String title;
  final String? subtitle;
  final String? ctaText;
  final String? ctaHref;
  final String? imageUrl;
  final String? badgeText;
  final String? bgColorHex;
  final String? textColorHex;
  final bool enabled;

  String? get ctaLabel => ctaText;

  factory StoreBanner.fromJson(
    Map<String, dynamic> json,
    int index, {
    String? baseUrl,
  }) {
    return StoreBanner(
      id: _asStr(json['id']) ?? 'banner_$index',
      title: _asStr(json['title']) ?? _asStr(json['heading']) ?? '',
      subtitle: _asStr(json['subtitle']) ?? _asStr(json['subheading']),
      ctaText: _asStr(json['ctaLabel']) ??
          _asStr(json['cta_label']) ??
          _asStr(json['cta_text']) ??
          _asStr(json['buttonText']),
      ctaHref: _asStr(json['ctaHref']) ??
          _asStr(json['cta_href']) ??
          _asStr(json['href']),
      imageUrl: resolveMediaUrl(
        _asStr(json['imageUrl']) ??
            _asStr(json['image_url']) ??
            _asStr(json['image']) ??
            _asStr(json['url']),
        baseUrl,
      ),
      badgeText: _asStr(json['badge']) ??
          _asStr(json['badge_text']) ??
          _asStr(json['tag']),
      bgColorHex: _asStr(json['bgColor']) ??
          _asStr(json['bg_color']) ??
          _asStr(json['backgroundColor']),
      textColorHex: _asStr(json['textColor']) ?? _asStr(json['text_color']),
      enabled: _asBool(json['enabled'], fallback: true),
    );
  }
}

class StoreCategory {
  const StoreCategory({
    required this.id,
    required this.name,
    this.imageUrl,
    this.description,
    this.itemCount = 0,
  });

  final String id;
  final String name;
  final String? imageUrl;
  final String? description;
  final int itemCount;

  factory StoreCategory.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final name = _asStr(json['name']) ?? 'General';
    return StoreCategory(
      id: _asStr(json['id']) ?? name.toLowerCase(),
      name: name,
      imageUrl: resolveMediaUrl(
        _asStr(json['image_url']) ?? _asStr(json['image']),
        baseUrl,
      ),
      description: _asStr(json['description']),
      itemCount: _asInt(json['items_count']) ?? _asInt(json['count']) ?? 0,
    );
  }
}

class StoreSubCategory {
  const StoreSubCategory({
    required this.id,
    required this.name,
    this.categoryId,
    this.categoryName,
    this.imageUrl,
    this.itemCount = 0,
  });

  final String id;
  final String name;
  final String? categoryId;
  final String? categoryName;
  final String? imageUrl;
  final int itemCount;

  factory StoreSubCategory.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final name = _asStr(json['name']) ?? 'Items';
    return StoreSubCategory(
      id: _asStr(json['id']) ?? name.toLowerCase(),
      name: name,
      categoryId: _asStr(json['category_id']) ?? _asStr(json['parent_id']),
      categoryName: _asStr(json['category']) ??
          _asStr(json['category_name']) ??
          _asStr(json['parent_name']),
      imageUrl: resolveMediaUrl(
        _asStr(json['image_url']) ?? _asStr(json['image']),
        baseUrl,
      ),
      itemCount: _asInt(json['items_count']) ?? _asInt(json['count']) ?? 0,
    );
  }
}

class ReturnPolicy {
  const ReturnPolicy({
    this.enabled = true,
    this.windowDays = 7,
    this.summary,
  });

  final bool enabled;
  final int windowDays;
  final String? summary;

  factory ReturnPolicy.fromJson(Map<String, dynamic> json) {
    return ReturnPolicy(
      enabled: _asBool(json['enabled'] ?? json['online_returns_enabled'], fallback: true),
      windowDays: _asInt(
            json['window_days'] ??
                json['returnWindowDays'] ??
                json['default_window_days'],
          ) ??
          7,
      summary: _asStr(json['summary']) ??
          _asStr(json['policyNotice']) ??
          _asStr(json['policy_text']),
    );
  }
}

class LoyaltyProgramInfo {
  const LoyaltyProgramInfo({
    this.enabled = false,
    this.onlineEnabled = false,
    this.enrolled = false,
    this.programName = 'Store Rewards',
    this.pointsBalance = 0,
    this.pointValuePaise = 100,
    this.minRedeemPoints = 10,
    this.tierName,
  });

  final bool enabled;
  final bool onlineEnabled;
  final bool enrolled;
  final String programName;
  final int pointsBalance;
  final int pointValuePaise;
  final int minRedeemPoints;
  final String? tierName;

  factory LoyaltyProgramInfo.fromJson(Map<String, dynamic> json) {
    final customer = _asMap(json['customer']);
    final program = _asMap(json['program']);
    final tier = _asMap(json['tier']);
    return LoyaltyProgramInfo(
      enabled: _asBool(json['enabled'] ?? program['enabled']),
      onlineEnabled: _asBool(
        json['onlineEnabled'] ??
            json['online_enabled'] ??
            program['onlineEnabled'] ??
            program['online_enabled'],
      ),
      enrolled: _asBool(json['enrolled'] ?? customer['enrolled']),
      programName: _asStr(json['programName'] ??
              program['programName'] ??
              json['name']) ??
          'Store Rewards',
      pointsBalance: _asInt(
            json['points_balance'] ??
                json['points'] ??
                customer['points_balance'],
          ) ??
          0,
      pointValuePaise: _asInt(
            json['redeem_paise_per_point'] ??
                json['point_value_paise'] ??
                json['redemption_value_paise'] ??
                json['redeemPaisePerPoint'] ??
                program['redeemPaisePerPoint'],
          ) ??
          100,
      minRedeemPoints: _asInt(
            json['min_redeem_points'] ??
                json['minRedeemPoints'] ??
                program['minRedeemPoints'],
          ) ??
          10,
      tierName: _asStr(json['tier_name'] ??
          tier['name'] ??
          customer['tier_name']),
    );
  }
}

class StorefrontDetail {
  const StorefrontDetail({
    required this.store,
    this.banners = const [],
    this.categories = const [],
    this.subCategories = const [],
    this.returnPolicy = const ReturnPolicy(),
    this.loyalty = const LoyaltyProgramInfo(),
    this.deliveryPromiseLabel,
    this.deliveryPromiseBadge,
    this.accentColorHex,
    this.activeGateways = const ['cod'],
    this.hasActiveCoupons = false,
    this.hasDeliverySlots = false,
    this.showLiveMap = true,
    this.showCategoryImages = true,
    this.showBanners = true,
    this.showMrpStrike = true,
    this.showDiscountBadge = true,
    this.voiceSearchEnabled = true,
    this.enableStorePickup = true,
    this.taxEnabled = true,
    this.taxScope = 'per_product',
    this.giftCardsEnabled = true,
    this.supportPhone,
    this.supportEmail,
    bool? isOpen,
    String? nextOpenLabel,
    String? hoursLabel,
    String? closedMessage,
    bool? allowScheduledOrdersWhenClosed,
  })  : _isOpenOverride = isOpen,
        _nextOpenLabelOverride = nextOpenLabel,
        _hoursLabelOverride = hoursLabel,
        _closedMessageOverride = closedMessage,
        _allowScheduledOverride = allowScheduledOrdersWhenClosed;

  final MarketplaceStore store;
  final List<StoreBanner> banners;
  final List<StoreCategory> categories;
  final List<StoreSubCategory> subCategories;
  final ReturnPolicy returnPolicy;
  final LoyaltyProgramInfo loyalty;
  final String? deliveryPromiseLabel;
  final String? deliveryPromiseBadge;
  final String? accentColorHex;
  final List<String> activeGateways;
  final bool hasActiveCoupons;
  final bool hasDeliverySlots;
  final bool showLiveMap;
  final bool showCategoryImages;
  final bool showBanners;
  final bool showMrpStrike;
  final bool showDiscountBadge;
  final bool voiceSearchEnabled;
  final bool enableStorePickup;
  final bool taxEnabled;
  final String taxScope;
  final bool giftCardsEnabled;
  final String? supportPhone;
  final String? supportEmail;

  final bool? _isOpenOverride;
  final String? _nextOpenLabelOverride;
  final String? _hoursLabelOverride;
  final String? _closedMessageOverride;
  final bool? _allowScheduledOverride;

  bool get isOpen => _isOpenOverride ?? store.isOpen;
  String? get nextOpenLabel => _nextOpenLabelOverride ?? store.nextOpenLabel;
  String? get hoursLabel => _hoursLabelOverride ?? store.hoursLabel;
  String? get closedMessage => _closedMessageOverride ?? store.closedMessage;
  bool get allowScheduledOrdersWhenClosed =>
      _allowScheduledOverride ?? store.allowScheduledOrdersWhenClosed;

  factory StorefrontDetail.fromJson(
    Map<String, dynamic> json, {
    MarketplaceStore? fallbackStore,
    String? baseUrl,
  }) {
    final onlineSettings = _asMap(json['online_store_settings'] ?? json['online_store']);
    final basics = _asMap(onlineSettings['basics']);
    final themeConfig = _asMap(onlineSettings['themeConfig']);
    final branding = _asMap(onlineSettings['branding']);
    final theme = _asMap(onlineSettings['theme']);
    final tenant = _asMap(json['tenant_settings'] ?? json['tenant']);
    final contact = _asMap(onlineSettings['contact']);
    final promise = _asMap(json['delivery_promise']);

    final accent = _asStr(branding['primaryColor']) ??
        _asStr(basics['primaryColor']) ??
        _asStr(theme['primaryColor']) ??
        _asStr(themeConfig['primaryColor']) ??
        _asStr(json['accent_color']) ??
        fallbackStore?.accentColorHex;

    final showBanners = _asBool(
      themeConfig['showBanners'] ?? theme['showBanners'] ?? json['show_banners'],
      fallback: true,
    );

    final rawBanners = (onlineSettings['banners'] ?? json['banners']) as List? ?? const [];
    final banners = <StoreBanner>[];
    for (var i = 0; i < rawBanners.length; i++) {
      final b = _asMap(rawBanners[i]);
      if (b.isEmpty) continue;
      final parsed = StoreBanner.fromJson(b, i, baseUrl: baseUrl);
      if (parsed.enabled &&
          (parsed.title.isNotEmpty || (parsed.imageUrl?.isNotEmpty ?? false))) {
        banners.add(parsed);
      }
    }

    // CRITICAL FIX #2: Prefer `category_catalog` (list of maps with id, name, image, description),
    // falling back cleanly to `List<String>` OR `List<Map>` in `categories`!
    final categories = <StoreCategory>[];
    final rawCatalog = json['category_catalog'];
    if (rawCatalog is List && rawCatalog.isNotEmpty) {
      for (final entry in rawCatalog) {
        if (entry is Map) {
          categories.add(StoreCategory.fromJson(_asMap(entry), baseUrl: baseUrl));
        } else if (entry is String && entry.trim().isNotEmpty) {
          final n = entry.trim();
          categories.add(StoreCategory(id: n.toLowerCase(), name: n));
        }
      }
    } else if (json['categories'] is List) {
      for (final entry in (json['categories'] as List)) {
        if (entry is Map) {
          categories.add(StoreCategory.fromJson(_asMap(entry), baseUrl: baseUrl));
        } else if (entry is String && entry.trim().isNotEmpty) {
          final n = entry.trim();
          categories.add(StoreCategory(id: n.toLowerCase(), name: n));
        }
      }
    }

    final subCategories = <StoreSubCategory>[];
    final rawSubCatalog = json['subcategory_catalog'];
    if (rawSubCatalog is List) {
      for (final entry in rawSubCatalog) {
        if (entry is Map) {
          subCategories.add(StoreSubCategory.fromJson(_asMap(entry), baseUrl: baseUrl));
        }
      }
    }

    final showCategoryImages = _asBool(
      basics['showCategoryImages'] ??
          themeConfig['showCategoryImages'] ??
          theme['showCategoryImages'] ??
          json['show_category_images'],
      fallback: true,
    );

    // CRITICAL FIX #3: Backend JSON key alignment
    final gateways = _asStringList(
      json['active_payment_gateways'] ?? json['active_gateways'],
    );
    final showMap = _asBool(
      json['show_tracking_live_map'] ?? json['show_live_map'],
      fallback: fallbackStore?.showLiveMap ?? true,
    );
    final promiseMode = (_asStr(promise['mode']) ??
            _asStr(promise['delivery_promise_mode']))
        ?.toLowerCase();
    final promiseLabel = _asStr(promise['summary_label']) ??
        _asStr(promise['estimated_delivery_label']) ??
        _asStr(promise['label']) ??
        _asStr(json['delivery_promise_label']) ??
        fallbackStore?.deliveryPromiseLabel;
    final promiseBadge = _asStr(promise['badge_label']);
    final promiseEta = promiseMode == 'days'
        ? null
        : (_asInt(promise['eta_minutes']) ??
            _asInt(promise['max_minutes']) ??
            _asInt(json['eta_minutes']) ??
            fallbackStore?.etaMinutes);

    final resolvedLogo = resolveMediaUrl(
          _asStr(branding['logoUrl']) ??
              _asStr(theme['logoUrl']) ??
              _asStr(json['logo_url']),
          baseUrl,
        ) ??
        fallbackStore?.logoUrl;

    final availability = _asMap(json['availability']);
    final parsedIsOpen = _asBool(
      json['is_open'] ??
          json['open_now'] ??
          availability['open_now'] ??
          availability['is_open'],
      fallback: fallbackStore?.isOpen ?? true,
    );
    final parsedNextOpenLabel = _asStr(json['next_open_label']) ??
        _asStr(availability['next_open_label']) ??
        fallbackStore?.nextOpenLabel;
    final parsedHoursLabel = _asStr(json['hours_label']) ??
        _asStr(availability['hours_label']) ??
        _formatHoursRange(
          _asStr(json['open']) ?? _asStr(availability['open']),
          _asStr(json['close']) ?? _asStr(availability['close']),
        ) ??
        fallbackStore?.hoursLabel;
    final parsedClosedMessage = _asStr(json['closed_message']) ??
        _asStr(availability['closed_message']) ??
        fallbackStore?.closedMessage;
    final parsedAllowScheduled = _asBool(
      json['allow_scheduled_orders_when_closed'] ??
          availability['allow_scheduled_orders_when_closed'] ??
          onlineSettings['allow_scheduled_orders_when_closed'],
      fallback: fallbackStore?.allowScheduledOrdersWhenClosed ?? false,
    );

    final parsedStore = MarketplaceStore(
      id: _asStr(json['id']) ?? fallbackStore?.id ?? (_asStr(json['slug']) ?? 'store'),
      tenantId: _asStr(json['tenant_id']) ?? fallbackStore?.tenantId,
      name: _asStr(json['name']) ?? fallbackStore?.name ?? 'Store',
      slug: _asStr(json['slug']) ?? fallbackStore?.slug ?? 'store',
      rawSlug: _asStr(json['raw_public_slug']) ?? fallbackStore?.rawSlug,
      category: _asStr(json['category']) ?? fallbackStore?.category ?? 'Store',
      city: _asStr(json['city']) ?? fallbackStore?.city,
      addressLine: _asStr(json['address_line']) ??
          _asStr(tenant['registeredAddress']) ??
          fallbackStore?.addressLine,
      pincode: _asStr(json['pincode']) ?? fallbackStore?.pincode,
      logoUrl: resolvedLogo,
      bannerUrl: banners.isNotEmpty ? banners.first.imageUrl : fallbackStore?.bannerUrl,
      accentColorHex: accent,
      isOpen: parsedIsOpen,
      openStatusLabel: _asStr(json['open_status_label']) ??
          parsedNextOpenLabel ??
          fallbackStore?.openStatusLabel,
      nextOpenLabel: parsedNextOpenLabel,
      hoursLabel: parsedHoursLabel,
      closedMessage: parsedClosedMessage,
      allowScheduledOrdersWhenClosed: parsedAllowScheduled,
      distanceKm: _asDouble(json['distance_km']) ?? fallbackStore?.distanceKm,
      etaMinutes: promiseEta,
      deliveryPromiseLabel: promiseLabel,
      deliveryPromiseBadge: _asStr(promise['badge_label']) ??
          fallbackStore?.deliveryPromiseBadge,
      rating: _asDouble(json['rating']) ?? fallbackStore?.rating,
      itemsCount: _asInt(json['items_count']) ?? fallbackStore?.itemsCount ?? 0,
      activeGateways: gateways.isEmpty
          ? (fallbackStore?.activeGateways ?? const ['cod'])
          : gateways,
      showLiveMap: showMap,
      lat: _asDouble(json['lat']) ?? fallbackStore?.lat,
      lng: _asDouble(json['lng']) ?? fallbackStore?.lng,
      deliveryFeePaise:
          _asInt(json['delivery_fee_paise']) ?? fallbackStore?.deliveryFeePaise ?? 0,
      freeDeliveryAbovePaise:
          _asInt(json['free_delivery_above_paise']) ??
              fallbackStore?.freeDeliveryAbovePaise,
    );

    final enableStorePickup = _asBool(
      json['enable_store_pickup'] ??
          themeConfig['enableStorePickupToggle'] ??
          theme['enableStorePickupToggle'] ??
          basics['enableStorePickup'],
      fallback: true,
    );

    final showMrpStrike = _asBool(
      themeConfig['showMrpStrike'] ??
          theme['showMrpStrike'] ??
          json['show_mrp_strike'],
      fallback: true,
    );

    final showDiscountBadge = _asBool(
      themeConfig['showDiscountPercentageBadge'] ??
          theme['showDiscountPercentageBadge'] ??
          themeConfig['showDiscountBadge'] ??
          theme['showDiscountBadge'] ??
          json['show_discount_badge'],
      fallback: true,
    );

    final aiSettings = _asMap(onlineSettings['ai']);
    final voiceSearchEnabled = _asBool(
      basics['voiceSearchEnabled'] ??
          aiSettings['voiceEnabled'] ??
          json['voice_search_enabled'],
      fallback: true,
    );

    final taxConfig = _asMap(json['tax_config']);
    final taxEnabled = _asBool(
      json['tax_enabled'] ?? taxConfig['tax_enabled'],
      fallback: true,
    );
    final rawTaxScope =
        _asStr(json['tax_scope']) ?? _asStr(taxConfig['tax_scope']);
    final taxScope = (rawTaxScope != null && rawTaxScope.isNotEmpty)
        ? rawTaxScope.toLowerCase()
        : 'per_product';
    final giftCardsEnabled = _asBool(
      json['gift_cards_enabled'],
      fallback: true,
    );

    return StorefrontDetail(
      store: parsedStore,
      banners: banners,
      categories: categories,
      subCategories: subCategories,
      returnPolicy:
          ReturnPolicy.fromJson(_asMap(onlineSettings['returns'] ?? json['returns_policy'])),
      loyalty: LoyaltyProgramInfo.fromJson(_asMap(onlineSettings['loyalty'] ?? json['loyalty'])),
      deliveryPromiseLabel: promiseLabel,
      deliveryPromiseBadge: promiseBadge,
      accentColorHex: accent,
      activeGateways: parsedStore.activeGateways,
      hasActiveCoupons: _asBool(json['has_active_coupons']),
      hasDeliverySlots: _asBool(json['has_delivery_slots']),
      showLiveMap: showMap,
      showCategoryImages: showCategoryImages,
      showBanners: showBanners,
      showMrpStrike: showMrpStrike,
      showDiscountBadge: showDiscountBadge,
      voiceSearchEnabled: voiceSearchEnabled,
      enableStorePickup: enableStorePickup,
      taxEnabled: taxEnabled,
      taxScope: taxScope,
      giftCardsEnabled: giftCardsEnabled,
      supportPhone: _asStr(tenant['supportPhone']) ??
          _asStr(contact['supportPhone']) ??
          _asStr(contact['phone']),
      supportEmail: _asStr(tenant['supportEmail']) ??
          _asStr(contact['supportEmail']) ??
          _asStr(contact['email']),
    );
  }
}

typedef StoreDetail = StorefrontDetail;

class ComboComponent {
  const ComboComponent({
    required this.name,
    required this.qty,
    this.storeItemId,
    this.sku,
  });

  final String? storeItemId;
  final String name;
  final String? sku;
  final double qty;

  factory ComboComponent.fromJson(Map<String, dynamic> json) {
    return ComboComponent(
      storeItemId: _asStr(json['store_item_id']),
      name: _asStr(json['name']) ?? 'Bundle Item',
      sku: _asStr(json['sku']),
      qty: _asDouble(json['qty']) ?? 1.0,
    );
  }

  Map<String, dynamic> toJson() => {
        'store_item_id': storeItemId,
        'name': name,
        'sku': sku,
        'qty': qty,
      };
}

class ProductVariantOption {
  const ProductVariantOption({
    required this.itemId,
    required this.label,
    required this.sellingPricePaise,
    this.mrpPaise,
    this.inStock = true,
    this.isAvailable = true,
    this.onHand,
    this.trackStock,
    this.unitShort,
    this.imageUrl,
    this.gallery = const [],
  });

  final String itemId;
  final String label;
  final int sellingPricePaise;
  final int? mrpPaise;
  final bool inStock;
  final bool isAvailable;
  final double? onHand;
  final bool? trackStock;
  final String? unitShort;
  final String? imageUrl;
  final List<String> gallery;

  String get id => itemId;
  String get variantLabel => label;

  bool get isOutOfStock =>
      !inStock || !isAvailable || (trackStock == true && onHand != null && onHand! <= 0);

  factory ProductVariantOption.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final details = _asMap(json['details']);
    final mergedGallery = <String>[];
    for (final src in [
      json['gallery'],
      json['images'],
      details['gallery'],
      details['images'],
    ]) {
      for (final raw in _asStringList(src)) {
        final resolved = resolveMediaUrl(raw, baseUrl);
        if (resolved != null && !mergedGallery.contains(resolved)) {
          mergedGallery.add(resolved);
        }
      }
    }
    return ProductVariantOption(
      itemId: _asStr(json['id']) ?? _asStr(json['item_id']) ?? '',
      label: _asStr(json['variant_label']) ?? _asStr(json['label']) ?? 'Standard',
      sellingPricePaise: _asInt(json['selling_price_paise']) ?? 0,
      mrpPaise: _asInt(json['mrp_paise']),
      inStock: _asBool(json['in_stock'], fallback: true),
      isAvailable: _asBool(json['is_available'], fallback: true),
      onHand: _asDouble(json['on_hand']) ?? _asDouble(json['available_qty']),
      trackStock: json.containsKey('track_stock')
          ? _asBool(json['track_stock'], fallback: true)
          : null,
      unitShort: _asStr(json['unit_short']),
      imageUrl: resolveMediaUrl(
        _asStr(json['image']) ?? _asStr(json['image_url']),
        baseUrl,
      ),
      gallery: mergedGallery,
    );
  }

  Map<String, dynamic> toJson() => {
        'item_id': itemId,
        'label': label,
        'selling_price_paise': sellingPricePaise,
        'mrp_paise': mrpPaise,
        'in_stock': inStock,
        'is_available': isAvailable,
        'on_hand': onHand,
        'track_stock': trackStock,
        'unit_short': unitShort,
        'image_url': imageUrl,
        'gallery': gallery,
      };
}

typedef ProductVariant = ProductVariantOption;

class ProductItem {
  const ProductItem({
    required this.id,
    required this.name,
    required this.sellingPricePaise,
    this.storeId,
    this.storeSlug,
    this.storeName,
    this.sku,
    this.mrpPaise,
    this.category,
    this.subCategory,
    this.brand,
    this.unitShort,
    this.soldBy = 'unit',
    this.imageUrl,
    this.gallery = const [],
    this.onHand = 10,
    this.trackStock = true,
    this.isAvailable = true,
    this.inStock = true,
    this.isReturnable = true,
    this.returnWindowDays,
    this.isPopular = false,
    this.description,
    this.variantGroupId,
    this.variantLabel,
    this.variantParentName,
    this.variants = const [],
    this.fashionEnabled = false,
    this.fabric,
    this.fitType,
    this.gender,
    this.sizes = const [],
    this.colors = const [],
    this.careInstructions,
    this.dietaryType,
    this.shelfLife,
    this.origin,
    this.nutritionalInfo,
    this.packSize,
    this.packConfigUnits,
    this.packagingType,
    this.productForm,
    this.sellingFormat,
    this.storageType,
    this.fssai,
    this.manufacturer,
    this.inventoryClassification,
    this.taxRatePct,
    this.rating,
    this.reviewCount,
    this.productType,
    this.taxType,
    this.comboComponents = const [],
  });

  final String id;
  final String? storeId;
  final String? storeSlug;
  final String? storeName;
  final String name;
  final String? sku;
  final int sellingPricePaise;
  final int? mrpPaise;
  final String? category;
  final String? subCategory;
  final String? brand;
  final String? unitShort;
  final String soldBy;
  final String? imageUrl;
  final List<String> gallery;
  final double onHand;
  final bool trackStock;
  final bool isAvailable;
  final bool inStock;
  final bool isReturnable;
  final int? returnWindowDays;
  final bool isPopular;
  final String? description;
  final String? variantGroupId;
  final String? variantLabel;
  final String? variantParentName;
  final List<ProductVariantOption> variants;
  final bool fashionEnabled;
  final String? fabric;
  final String? fitType;
  final String? gender;
  final List<String> sizes;
  final List<String> colors;
  final String? careInstructions;
  final String? dietaryType;
  final String? shelfLife;
  final String? origin;
  final String? nutritionalInfo;
  final String? packSize;
  final String? packConfigUnits;
  final String? packagingType;
  final String? productForm;
  final String? sellingFormat;
  final String? storageType;
  final String? fssai;
  final String? manufacturer;
  final String? inventoryClassification;
  final double? taxRatePct;
  final double? rating;
  final int? reviewCount;
  final String? productType;
  final String? taxType;
  final List<ComboComponent> comboComponents;

  bool get isOutOfStock =>
      !inStock || !isAvailable || (trackStock && onHand <= 0);

  int? get maxOrderQty =>
      (trackStock && onHand > 0) ? onHand.floor() : null;

  /// Strictly returns null if description is empty or whitespace-only.
  String? get trimmedDescription {
    final s = description?.trim();
    return (s == null || s.isEmpty) ? null : s;
  }

  List<String> get allImages {
    final list = <String>[];
    if (imageUrl != null && imageUrl!.trim().isNotEmpty) {
      list.add(imageUrl!.trim());
    }
    for (final g in gallery) {
      if (g.trim().isNotEmpty && !list.contains(g.trim())) {
        list.add(g.trim());
      }
    }
    return list;
  }

  String get displaySubtitle {
    final parts = <String>[];
    if (variantLabel != null && variantLabel!.isNotEmpty) {
      parts.add(variantLabel!);
    } else if (unitShort != null && unitShort!.isNotEmpty) {
      parts.add(unitShort!);
    }
    if (brand != null && brand!.isNotEmpty) {
      parts.add(brand!);
    }
    return parts.join(' · ');
  }

  String get packUnitLabel {
    if (variantLabel != null && variantLabel!.trim().isNotEmpty) {
      return variantLabel!.trim();
    }
    if (unitShort != null && unitShort!.trim().isNotEmpty) {
      return unitShort!.trim();
    }
    return '';
  }

  factory ProductItem.fromJson(
    Map<String, dynamic> json, {
    String? fallbackStoreSlug,
    String? fallbackStoreName,
    String? baseUrl,
  }) {
    final details = _asMap(json['details']);
    final storeObj = _asMap(json['store']);
    final rawDesc = _asStr(json['description']) ?? _asStr(details['description']);
    final rawCombos =
        (json['combo_components'] ?? details['combo_components']) as List? ?? const [];
    final rawVariants = (json['variants'] as List?) ?? const [];

    // Merge & dedupe gallery from all possible backend locations & resolve relative URLs!
    final mergedGallery = <String>[];
    for (final src in [
      json['gallery'],
      json['images'],
      details['gallery'],
      details['images'],
    ]) {
      for (final raw in _asStringList(src)) {
        final resolved = resolveMediaUrl(raw, baseUrl);
        if (resolved != null && !mergedGallery.contains(resolved)) {
          mergedGallery.add(resolved);
        }
      }
    }

    final resolvedImg = resolveMediaUrl(
      _asStr(json['image']) ?? _asStr(json['image_url']),
      baseUrl,
    );

    return ProductItem(
      id: _asStr(json['id']) ?? _asStr(json['store_item_id']) ?? 'item',
      storeId: _asStr(json['store_id']) ?? _asStr(storeObj['id']),
      storeSlug: _asStr(json['store_slug']) ?? _asStr(storeObj['slug']) ?? fallbackStoreSlug,
      storeName: _asStr(json['store_name']) ?? _asStr(storeObj['name']) ?? fallbackStoreName,
      name: _asStr(json['name']) ?? 'Product',
      sku: _asStr(json['sku']),
      sellingPricePaise: _asInt(json['selling_price_paise']) ?? _asInt(json['price_paise']) ?? 0,
      mrpPaise: _asInt(json['mrp_paise']),
      category: _asStr(json['category']),
      subCategory: _asStr(json['sub_category']) ?? _asStr(json['subcategory']),
      brand: _asStr(json['brand']),
      unitShort: _asStr(json['unit_short']) ?? _asStr(json['unit']),
      soldBy: _asStr(json['sold_by']) ?? 'unit',
      imageUrl: resolvedImg ?? (mergedGallery.isNotEmpty ? mergedGallery.first : null),
      gallery: mergedGallery,
      onHand: _asDouble(json['on_hand']) ?? _asDouble(json['available_qty']) ?? 10.0,
      trackStock: _asBool(json['track_stock'], fallback: true),
      isAvailable: _asBool(json['is_available'], fallback: true),
      inStock: _asBool(json['in_stock'], fallback: true),
      isReturnable: _asBool(json['is_returnable'], fallback: true),
      returnWindowDays: _asInt(json['return_window_days']),
      isPopular: _asBool(json['is_popular']),
      description: rawDesc,
      variantGroupId: _asStr(json['variant_group_id']),
      variantLabel: _asStr(json['variant_label']),
      variantParentName: _asStr(json['variant_parent_name']),
      variants: rawVariants
          .map((v) => ProductVariantOption.fromJson(_asMap(v), baseUrl: baseUrl))
          .where((v) => v.itemId.isNotEmpty)
          .toList(),
      fashionEnabled: _asBool(json['fashion_enabled']) || _asBool(details['fashion_enabled']),
      fabric: _asStr(json['fabric']) ?? _asStr(details['fabric']),
      fitType: _asStr(json['fit_type']) ?? _asStr(details['fit_type']),
      gender: _asStr(json['gender']) ?? _asStr(details['gender']),
      sizes: _asStringList(json['sizes'] ?? details['sizes']),
      colors: _asStringList(json['colors'] ?? details['colors']),
      careInstructions: _asStr(json['care_instructions']) ?? _asStr(details['care_instructions']),
      dietaryType: _asStr(json['dietary_type']) ?? _asStr(details['dietary_type']),
      shelfLife: _formatShelfLife(json, details),
      origin: _asStr(json['origin']) ?? _asStr(details['origin']) ?? _asStr(details['country_of_origin']),
      nutritionalInfo: _formatNutritionalInfo(
        json['nutritional_info'] ??
            json['nutrition'] ??
            details['nutritional_info'] ??
            details['nutrition'] ??
            details['nutritional_facts'],
      ),
      packSize: _asStr(json['pack_size']) ?? _asStr(details['pack_size']),
      packConfigUnits: _asStr(json['pack_config_units']) ?? _asStr(details['pack_config_units']),
      packagingType: _asStr(json['packaging_type']) ?? _asStr(details['packaging_type']),
      productForm: _asStr(json['product_form']) ?? _asStr(details['product_form']),
      sellingFormat: _asStr(json['selling_format']) ?? _asStr(details['selling_format']),
      storageType: _asStr(json['storage_type']) ??
          _asStr(details['storage_type']) ??
          _asStr(json['storage_instructions']) ??
          _asStr(details['storage_instructions']) ??
          _asStr(json['storage']) ??
          _asStr(details['storage']),
      fssai: _asStr(json['fssai_license_no']) ??
          _asStr(details['fssai_license_no']) ??
          _asStr(json['fssai_license']) ??
          _asStr(details['fssai_license']) ??
          _asStr(json['fssai']) ??
          _asStr(details['fssai']),
      manufacturer: _asStr(json['manufacturer']) ?? _asStr(details['manufacturer']),
      inventoryClassification: _asStr(json['inventory_classification']) ??
          _asStr(details['inventory_classification']),
      taxRatePct: _asDouble(json['tax_rate']) ?? _asDouble(json['gst_pct']),
      rating: _asDouble(json['avg_rating']) ??
          _asDouble(json['rating']) ??
          _asDouble(details['rating']),
      reviewCount: _asInt(json['review_count']) ?? _asInt(details['review_count']),
      productType: _asStr(json['product_type']) ??
          _asStr(details['product_type']) ??
          _asStr(details['type']),
      taxType: _asStr(json['tax_type']) ?? _asStr(details['tax_type']),
      comboComponents: rawCombos
          .map((c) => ComboComponent.fromJson(_asMap(c)))
          .toList(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'store_id': storeId,
        'store_slug': storeSlug,
        'store_name': storeName,
        'name': name,
        'sku': sku,
        'selling_price_paise': sellingPricePaise,
        'mrp_paise': mrpPaise,
        'category': category,
        'sub_category': subCategory,
        'brand': brand,
        'unit_short': unitShort,
        'sold_by': soldBy,
        'image': imageUrl,
        'gallery': gallery,
        'on_hand': onHand,
        'track_stock': trackStock,
        'is_available': isAvailable,
        'in_stock': inStock,
        'is_returnable': isReturnable,
        'return_window_days': returnWindowDays,
        'is_popular': isPopular,
        'description': description,
        'variant_group_id': variantGroupId,
        'variant_label': variantLabel,
        'variant_parent_name': variantParentName,
        'variants': variants.map((v) => v.toJson()).toList(),
        'fashion_enabled': fashionEnabled,
        'fabric': fabric,
        'fit_type': fitType,
        'gender': gender,
        'sizes': sizes,
        'colors': colors,
        'care_instructions': careInstructions,
        'dietary_type': dietaryType,
        'shelf_life': shelfLife,
        'origin': origin,
        'nutritional_info': nutritionalInfo,
        'pack_size': packSize,
        'pack_config_units': packConfigUnits,
        'packaging_type': packagingType,
        'product_form': productForm,
        'selling_format': sellingFormat,
        'storage_type': storageType,
        'fssai_license_no': fssai,
        'manufacturer': manufacturer,
        'inventory_classification': inventoryClassification,
        'tax_rate': taxRatePct,
        'avg_rating': rating,
        'rating': rating,
        'review_count': reviewCount,
        'product_type': productType,
        'tax_type': taxType,
        'combo_components': comboComponents.map((c) => c.toJson()).toList(),
      };

  ProductItem copyWith({
    String? id,
    String? name,
    int? sellingPricePaise,
    int? mrpPaise,
    bool clearMrp = false,
    String? variantLabel,
    String? unitShort,
    String? imageUrl,
    List<String>? gallery,
    List<ProductVariantOption>? variants,
    double? onHand,
    bool? trackStock,
    bool? isAvailable,
    bool? inStock,
    String? description,
    String? nutritionalInfo,
    String? packSize,
    String? packConfigUnits,
    String? packagingType,
    String? productForm,
    String? sellingFormat,
    String? storageType,
    String? fssai,
    String? manufacturer,
    String? inventoryClassification,
    double? rating,
    int? reviewCount,
  }) {
    return ProductItem(
      id: id ?? this.id,
      storeId: storeId,
      storeSlug: storeSlug,
      storeName: storeName,
      name: name ?? this.name,
      sku: sku,
      sellingPricePaise: sellingPricePaise ?? this.sellingPricePaise,
      mrpPaise: clearMrp ? null : (mrpPaise ?? this.mrpPaise),
      category: category,
      subCategory: subCategory,
      brand: brand,
      unitShort: unitShort ?? this.unitShort,
      soldBy: soldBy,
      imageUrl: imageUrl ?? this.imageUrl,
      gallery: gallery ?? this.gallery,
      onHand: onHand ?? this.onHand,
      trackStock: trackStock ?? this.trackStock,
      isAvailable: isAvailable ?? this.isAvailable,
      inStock: inStock ?? this.inStock,
      isReturnable: isReturnable,
      returnWindowDays: returnWindowDays,
      isPopular: isPopular,
      description: description ?? this.description,
      variantGroupId: variantGroupId,
      variantLabel: variantLabel ?? this.variantLabel,
      variantParentName: variantParentName,
      variants: variants ?? this.variants,
      fashionEnabled: fashionEnabled,
      fabric: fabric,
      fitType: fitType,
      gender: gender,
      sizes: sizes,
      colors: colors,
      careInstructions: careInstructions,
      dietaryType: dietaryType,
      shelfLife: shelfLife,
      origin: origin,
      nutritionalInfo: nutritionalInfo ?? this.nutritionalInfo,
      packSize: packSize ?? this.packSize,
      packConfigUnits: packConfigUnits ?? this.packConfigUnits,
      packagingType: packagingType ?? this.packagingType,
      productForm: productForm ?? this.productForm,
      sellingFormat: sellingFormat ?? this.sellingFormat,
      storageType: storageType ?? this.storageType,
      fssai: fssai ?? this.fssai,
      manufacturer: manufacturer ?? this.manufacturer,
      inventoryClassification:
          inventoryClassification ?? this.inventoryClassification,
      taxRatePct: taxRatePct,
      rating: rating ?? this.rating,
      reviewCount: reviewCount ?? this.reviewCount,
      productType: productType,
      taxType: taxType,
      comboComponents: comboComponents,
    );
  }

  /// Synchronizes active item pricing, MRP, stock, max quantity cap, unit &
  /// gallery to the chosen [ProductVariantOption].
  ProductItem applyVariant(ProductVariantOption variant) {
    final hasVariantImage =
        variant.imageUrl != null && variant.imageUrl!.trim().isNotEmpty;
    final hasVariantGallery = variant.gallery.isNotEmpty || hasVariantImage;
    return copyWith(
      id: variant.itemId,
      sellingPricePaise: variant.sellingPricePaise,
      mrpPaise: variant.mrpPaise,
      clearMrp: variant.mrpPaise == null,
      variantLabel: variant.label,
      unitShort: variant.unitShort ?? variant.label,
      imageUrl: hasVariantImage
          ? variant.imageUrl!.trim()
          : (variant.gallery.isNotEmpty ? variant.gallery.first : imageUrl),
      gallery: hasVariantGallery
          ? (variant.gallery.isNotEmpty
              ? variant.gallery
              : [variant.imageUrl!.trim()])
          : gallery,
      inStock: variant.inStock,
      isAvailable: variant.isAvailable,
      onHand: variant.onHand ?? onHand,
      trackStock: variant.trackStock ?? trackStock,
    );
  }
}

class CartItem {
  const CartItem({
    required this.item,
    required this.qty,
    this.selectedSize,
    this.selectedColor,
    this.note,
  });

  final ProductItem item;
  final int qty;
  final String? selectedSize;
  final String? selectedColor;
  final String? note;

  String get lineKey => '${item.id}|${selectedSize ?? ''}|${selectedColor ?? ''}';

  int get lineTotalPaise => item.sellingPricePaise * qty;
  int get lineMrpPaise => (item.mrpPaise ?? item.sellingPricePaise) * qty;
  int get lineSavingsPaise => (lineMrpPaise - lineTotalPaise).clamp(0, 1 << 30);

  CartItem copyWith({
    ProductItem? item,
    int? qty,
    String? selectedSize,
    String? selectedColor,
    String? note,
  }) {
    return CartItem(
      item: item ?? this.item,
      qty: qty ?? this.qty,
      selectedSize: selectedSize ?? this.selectedSize,
      selectedColor: selectedColor ?? this.selectedColor,
      note: note ?? this.note,
    );
  }

  Map<String, dynamic> toJson() => {
        'item': item.toJson(),
        'qty': qty,
        'selected_size': selectedSize,
        'selected_color': selectedColor,
        'note': note,
      };

  factory CartItem.fromJson(Map<String, dynamic> json, {String? baseUrl}) {
    return CartItem(
      item: ProductItem.fromJson(_asMap(json['item']), baseUrl: baseUrl),
      qty: (_asInt(json['qty']) ?? 1).clamp(1, 999),
      selectedSize: _asStr(json['selected_size']),
      selectedColor: _asStr(json['selected_color']),
      note: _asStr(json['note']),
    );
  }
}

class AppliedPromotion {
  const AppliedPromotion({
    required this.id,
    required this.name,
    this.code,
    required this.promoType,
    required this.discountPaise,
    this.autoApplied = true,
  });

  final String id;
  final String name;
  final String? code;
  final String promoType;
  final int discountPaise;
  final bool autoApplied;

  factory AppliedPromotion.fromJson(Map<String, dynamic> json) =>
      AppliedPromotion(
        id: _asStr(json['id']) ?? '',
        name: _asStr(json['name']) ?? 'Special Offer',
        code: _asStr(json['code']),
        promoType: _asStr(json['promo_type']) ?? 'bogo',
        discountPaise: _asInt(json['discount_paise']) ?? 0,
        autoApplied: _asBool(json['auto_applied'], fallback: true),
      );
}

class FreePromoItem {
  const FreePromoItem({
    required this.storeItemId,
    required this.name,
    required this.qty,
    this.promotionId = '',
    this.promotionName = '',
  });

  final String storeItemId;
  final String name;
  final double qty;
  final String promotionId;
  final String promotionName;

  factory FreePromoItem.fromJson(Map<String, dynamic> json) => FreePromoItem(
        storeItemId: _asStr(json['store_item_id']) ?? '',
        name: _asStr(json['name']) ?? 'Free Item',
        qty: _asDouble(json['qty']) ?? 1.0,
        promotionId: _asStr(json['promotion_id']) ?? '',
        promotionName: _asStr(json['promotion_name']) ?? '',
      );
}

class AppliedGiftCard {
  const AppliedGiftCard({
    required this.code,
    required this.balancePaise,
    required this.appliedPaise,
    required this.remainingBalancePaise,
    this.expiresAt,
  });

  final String code;
  final int balancePaise;
  final int appliedPaise;
  final int remainingBalancePaise;
  final String? expiresAt;

  factory AppliedGiftCard.fromJson(Map<String, dynamic> json) =>
      AppliedGiftCard(
        code: _asStr(json['code']) ?? '',
        balancePaise: _asInt(json['balance_paise']) ?? 0,
        appliedPaise: _asInt(json['applied_paise']) ?? 0,
        remainingBalancePaise: _asInt(json['remaining_balance_paise']) ?? 0,
        expiresAt: _asStr(json['expires_at']),
      );
}

class GiftCardLookupResult {
  const GiftCardLookupResult({
    required this.valid,
    required this.code,
    this.status = 'active',
    this.balancePaise = 0,
    this.expiresAt,
    this.requiresPin = false,
    this.error,
  });

  final bool valid;
  final String code;
  final String status;
  final int balancePaise;
  final String? expiresAt;
  final bool requiresPin;
  final String? error;

  factory GiftCardLookupResult.fromJson(
    Map<String, dynamic> json, {
    String fallbackCode = '',
  }) =>
      GiftCardLookupResult(
        valid: _asBool(json['valid'], fallback: false),
        code: _asStr(json['code']) ?? fallbackCode,
        status: _asStr(json['status']) ?? 'active',
        balancePaise: _asInt(json['balance_paise']) ?? 0,
        expiresAt: _asStr(json['expires_at']),
        requiresPin: _asBool(json['requires_pin'], fallback: false),
        error: _asStr(json['error']),
      );
}

class CartQuote {
  const CartQuote({
    required this.subtotalPaise,
    required this.grandTotalPaise,
    this.mrpTotalPaise = 0,
    this.itemSavingsPaise = 0,
    this.promoDiscountPaise = 0,
    this.appliedPromotions = const [],
    this.freeItems = const [],
    this.lineDiscounts = const {},
    this.couponDiscountPaise = 0,
    this.loyaltyDiscountPaise = 0,
    this.giftCardDiscountPaise = 0,
    this.appliedGiftCard,
    this.giftCardError,
    this.giftCardsEnabled = true,
    this.payableTotalPaise,
    this.taxPaise = 0,
    this.taxEnabled = true,
    this.taxInclusive = true,
    this.cgstPaise = 0,
    this.sgstPaise = 0,
    this.igstPaise = 0,
    this.cessPaise = 0,
    this.packagingFeePaise = 0,
    this.deliveryFeePaise = 0,
    this.codFeePaise = 0,
    this.codFeeConfigPaise = 0,
    this.codMinOrderPaise,
    this.codMaxOrderPaise,
    this.codEligible = true,
    this.codReason,
    this.codInstructions,
    this.canCheckout = true,
    this.tipPaise = 0,
    this.standardDeliveryFeePaise,
    this.appliedCouponCode,
    this.couponMessage,
    this.couponError,
    this.freeDeliveryRemainingPaise,
    this.isServerQuoted = false,
  });

  final int subtotalPaise;
  final int mrpTotalPaise;
  final int itemSavingsPaise;
  final int promoDiscountPaise;
  final List<AppliedPromotion> appliedPromotions;
  final List<FreePromoItem> freeItems;
  final Map<String, int> lineDiscounts;
  final int couponDiscountPaise;
  final int loyaltyDiscountPaise;
  final int giftCardDiscountPaise;
  final AppliedGiftCard? appliedGiftCard;
  final String? giftCardError;
  final bool giftCardsEnabled;
  final int? payableTotalPaise;
  final int taxPaise;
  final bool taxEnabled;
  final bool taxInclusive;
  final int cgstPaise;
  final int sgstPaise;
  final int igstPaise;
  final int cessPaise;
  final int packagingFeePaise;
  final int deliveryFeePaise;
  final int codFeePaise;
  final int codFeeConfigPaise;
  final int? codMinOrderPaise;
  final int? codMaxOrderPaise;
  final bool codEligible;
  final String? codReason;
  final String? codInstructions;
  final bool canCheckout;
  final int tipPaise;
  final int? standardDeliveryFeePaise;
  final int grandTotalPaise;
  final String? appliedCouponCode;
  final String? couponMessage;
  final String? couponError;
  final int? freeDeliveryRemainingPaise;
  final bool isServerQuoted;

  int get totalSavingsPaise =>
      itemSavingsPaise +
      promoDiscountPaise +
      couponDiscountPaise +
      loyaltyDiscountPaise;

  int get effectivePayablePaise =>
      payableTotalPaise ??
      (grandTotalPaise - giftCardDiscountPaise).clamp(0, 1 << 30);

  double freeQtyForItem(String storeItemId) {
    var total = 0.0;
    for (final fi in freeItems) {
      if (fi.storeItemId == storeItemId) {
        total += fi.qty;
      }
    }
    return total;
  }

  factory CartQuote.localFallback(
    List<CartItem> items, {
    int deliveryFeePaise = 0,
    int codFeePaise = 0,
    int codFeeConfigPaise = 0,
    int? codMinOrderPaise,
    int? codMaxOrderPaise,
    bool codEligible = true,
    String? codReason,
    String? codInstructions,
    bool canCheckout = true,
    bool taxEnabled = true,
    bool taxInclusive = true,
    int cgstPaise = 0,
    int sgstPaise = 0,
    int igstPaise = 0,
    int cessPaise = 0,
    int tipPaise = 0,
    int promoDiscountPaise = 0,
    int couponDiscountPaise = 0,
    int loyaltyDiscountPaise = 0,
    int giftCardDiscountPaise = 0,
    bool giftCardsEnabled = true,
    String? appliedCouponCode,
  }) {
    final subtotal = items.fold<int>(0, (s, c) => s + c.lineTotalPaise);
    final mrp = items.fold<int>(0, (s, c) => s + c.lineMrpPaise);
    final savings = (mrp - subtotal).clamp(0, 1 << 30);
    final safeTip = tipPaise < 0 ? 0 : tipPaise;
    final safeCodFee = codFeePaise < 0 ? 0 : codFeePaise;
    final grand = (subtotal -
            promoDiscountPaise -
            couponDiscountPaise -
            loyaltyDiscountPaise +
            deliveryFeePaise +
            safeCodFee +
            safeTip)
        .clamp(0, 1 << 30);
    final payable = (grand - giftCardDiscountPaise).clamp(0, 1 << 30);
    return CartQuote(
      subtotalPaise: subtotal,
      mrpTotalPaise: mrp,
      itemSavingsPaise: savings,
      promoDiscountPaise: promoDiscountPaise,
      couponDiscountPaise: couponDiscountPaise,
      loyaltyDiscountPaise: loyaltyDiscountPaise,
      giftCardDiscountPaise: giftCardDiscountPaise,
      giftCardsEnabled: giftCardsEnabled,
      payableTotalPaise: payable,
      taxPaise: 0,
      taxEnabled: taxEnabled,
      taxInclusive: taxInclusive,
      cgstPaise: cgstPaise,
      sgstPaise: sgstPaise,
      igstPaise: igstPaise,
      cessPaise: cessPaise,
      deliveryFeePaise: deliveryFeePaise,
      codFeePaise: safeCodFee,
      codFeeConfigPaise: codFeeConfigPaise < 0 ? 0 : codFeeConfigPaise,
      codMinOrderPaise: codMinOrderPaise,
      codMaxOrderPaise: codMaxOrderPaise,
      codEligible: codEligible,
      codReason: codReason,
      codInstructions: codInstructions,
      canCheckout: canCheckout,
      tipPaise: safeTip,
      grandTotalPaise: grand,
      appliedCouponCode: appliedCouponCode,
      isServerQuoted: false,
    );
  }

  factory CartQuote.fromJson(Map<String, dynamic> json, List<CartItem> items) {
    final fallbackMrp = items.fold<int>(0, (s, c) => s + c.lineMrpPaise);
    final subtotal = _asInt(json['subtotal_paise']) ??
        items.fold<int>(0, (s, c) => s + c.lineTotalPaise);
    final appliedCoupon = _asMap(json['applied_coupon']);
    final coupon = _asMap(json['coupon']);
    final promoDisc = _asInt(json['promo_discount_paise']) ?? 0;
    final appliedPromos = (json['applied_promotions'] is List)
        ? (json['applied_promotions'] as List)
            .whereType<Map>()
            .map((e) => AppliedPromotion.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : const <AppliedPromotion>[];
    final freeItemsList = (json['free_items'] is List)
        ? (json['free_items'] as List)
            .whereType<Map>()
            .map((e) => FreePromoItem.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : const <FreePromoItem>[];
    final rawLineDiscs = json['line_discounts'];
    final lineDiscountsMap = <String, int>{};
    if (rawLineDiscs is Map) {
      rawLineDiscs.forEach((k, v) {
        final iv = _asInt(v) ?? 0;
        if (iv > 0) lineDiscountsMap[k.toString()] = iv;
      });
    }
    final loyaltyDisc = _asInt(json['loyalty_discount_paise']) ?? 0;
    final couponDisc = _asInt(json['coupon_discount_paise']) ??
        _asInt(appliedCoupon['discount_paise']) ??
        (promoDisc == 0 && loyaltyDisc == 0
            ? (_asInt(json['discount_paise']) ?? 0)
            : 0);
    final gcDisc = _asInt(json['gift_card_discount_paise']) ?? 0;
    final appliedGcRaw = _asMap(json['applied_gift_card']);
    final appliedGc = appliedGcRaw.isNotEmpty
        ? AppliedGiftCard.fromJson(appliedGcRaw)
        : null;
    final tax = _asInt(json['tax_paise']) ?? _asInt(json['gst_paise']) ?? 0;
    final taxEnabled = _asBool(json['tax_enabled'], fallback: true);
    final taxInclusive = _asBool(json['tax_inclusive'], fallback: true);
    final cgst = (_asInt(json['cgst_paise']) ?? 0).clamp(0, 1 << 30);
    final sgst = (_asInt(json['sgst_paise']) ?? 0).clamp(0, 1 << 30);
    final igst = (_asInt(json['igst_paise']) ?? 0).clamp(0, 1 << 30);
    final cess = (_asInt(json['cess_paise']) ?? 0).clamp(0, 1 << 30);
    final packaging = _asInt(json['packaging_fee_paise']) ?? 0;
    final delivery = _asInt(json['delivery_fee_paise']) ?? 0;
    final codFee = (_asInt(json['cod_fee_paise']) ?? 0).clamp(0, 1 << 30);
    final codFeeConfig =
        (_asInt(json['cod_fee_config_paise']) ?? 0).clamp(0, 1 << 30);
    final codMinOrder = _asInt(json['cod_min_order_paise']);
    final codMaxOrder = _asInt(json['cod_max_order_paise']);
    final codEligible = _asBool(json['cod_eligible'], fallback: true);
    final codReason = _asStr(json['cod_reason']);
    final codInstructions = _asStr(json['cod_instructions']);
    final canCheckout = _asBool(json['can_checkout'], fallback: true);
    final tip = (_asInt(json['tip_paise']) ?? 0).clamp(0, 1 << 30);
    final standardDelivery = _asInt(json['standard_delivery_fee_paise']);
    final grand = _asInt(json['grand_total_paise']) ??
        _asInt(json['total_paise']) ??
        (subtotal -
                promoDisc -
                couponDisc -
                loyaltyDisc +
                tax +
                packaging +
                delivery +
                codFee +
                tip)
            .clamp(0, 1 << 30);
    final payable = _asInt(json['payable_total_paise']) ??
        (grand - gcDisc).clamp(0, 1 << 30);
    final mrpTotal = _asInt(json['mrp_total_paise']) ?? fallbackMrp;
    final mrpSavings = _asInt(json['mrp_savings_paise']) ??
        (mrpTotal - subtotal).clamp(0, 1 << 30);

    return CartQuote(
      subtotalPaise: subtotal,
      mrpTotalPaise: mrpTotal,
      itemSavingsPaise: mrpSavings,
      promoDiscountPaise: promoDisc,
      appliedPromotions: appliedPromos,
      freeItems: freeItemsList,
      lineDiscounts: lineDiscountsMap,
      couponDiscountPaise: couponDisc,
      loyaltyDiscountPaise: loyaltyDisc,
      giftCardDiscountPaise: gcDisc,
      appliedGiftCard: appliedGc,
      giftCardError: _asStr(json['gift_card_error']),
      giftCardsEnabled: _asBool(json['gift_cards_enabled'], fallback: true),
      payableTotalPaise: payable,
      taxPaise: tax,
      taxEnabled: taxEnabled,
      taxInclusive: taxInclusive,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: igst,
      cessPaise: cess,
      packagingFeePaise: packaging,
      deliveryFeePaise: delivery,
      codFeePaise: codFee,
      codFeeConfigPaise: codFeeConfig,
      codMinOrderPaise: codMinOrder,
      codMaxOrderPaise: codMaxOrder,
      codEligible: codEligible,
      codReason: codReason,
      codInstructions: codInstructions,
      canCheckout: canCheckout,
      tipPaise: tip,
      standardDeliveryFeePaise: standardDelivery,
      grandTotalPaise: grand,
      appliedCouponCode: _asStr(appliedCoupon['code']) ??
          _asStr(json['applied_coupon_code']) ??
          _asStr(coupon['code']),
      couponMessage: _asStr(json['coupon_message']) ?? _asStr(coupon['message']),
      couponError: _asStr(json['coupon_error']),
      freeDeliveryRemainingPaise: _asInt(json['free_delivery_gap_paise']) ??
          _asInt(json['free_delivery_remaining_paise']),
      isServerQuoted: true,
    );
  }
}

class CouponItem {
  const CouponItem({
    required this.code,
    required this.title,
    this.description,
    this.discountLabel,
    this.minOrderPaise,
    this.maxDiscountPaise,
  });

  final String code;
  final String title;
  final String? description;
  final String? discountLabel;
  final int? minOrderPaise;
  final int? maxDiscountPaise;

  factory CouponItem.fromJson(Map<String, dynamic> json) {
    final code = _asStr(json['code']) ?? 'SAVE';
    final kind = _asStr(json['kind'])?.toLowerCase();
    final type = kind ??
        _asStr(json['discount_type'])?.toLowerCase() ??
        _asStr(json['type'])?.toLowerCase();
    final isPercent = type == 'percent' || type == 'percentage';
    final rawVal = _asInt(json['value']) ?? _asInt(json['discount_value']) ?? 0;
    final paiseVal = _asInt(json['discount_value_paise']);

    String? label = _asStr(json['discount_label']);
    if (label == null) {
      if (isPercent && rawVal > 0) {
        label = '$rawVal% OFF';
      } else if (kind != null && rawVal > 0) {
        // Backend `/coupons` sends `kind` ('flat'/'fixed') and flat rupees directly in `value`!
        label = 'Flat ₹$rawVal OFF';
      } else if (paiseVal != null && paiseVal > 0) {
        label = 'Flat ₹${(paiseVal / 100).round()} OFF';
      } else if (rawVal > 0) {
        label = 'Flat ₹$rawVal OFF';
      }
    }
    return CouponItem(
      code: code,
      title: _asStr(json['title']) ?? _asStr(json['name']) ?? (label ?? code),
      description: _asStr(json['description']),
      discountLabel: label,
      minOrderPaise: _asInt(json['min_order_paise']),
      maxDiscountPaise: _asInt(json['max_discount_paise']),
    );
  }
}

class DeliverySlot {
  const DeliverySlot({
    required this.id,
    required this.label,
    this.date,
    this.windowText,
    this.feePaise = 0,
    this.isAvailable = true,
    this.isExpress = false,
  });

  final String id;
  final String? date;
  final String label;
  final String? windowText;
  final int feePaise;
  final bool isAvailable;
  final bool isExpress;

  factory DeliverySlot.fromJson(Map<String, dynamic> json) {
    final start = _asStr(json['start_time']);
    final end = _asStr(json['end_time']);
    final window = _asStr(json['window_text']) ??
        (start != null && end != null ? '$start – $end' : null);
    return DeliverySlot(
      id: _asStr(json['id']) ?? 'slot',
      date: _asStr(json['date']) ?? _asStr(json['slot_date']),
      label: _asStr(json['label']) ?? window ?? 'Standard Slot',
      windowText: window,
      feePaise: _asInt(json['fee_paise']) ?? _asInt(json['extra_charge_paise']) ?? 0,
      isAvailable: _asBool(json['is_available'] ?? json['available'], fallback: true),
      isExpress: _asBool(json['is_express']),
    );
  }
}

class PaymentGatewayOption {
  const PaymentGatewayOption({
    required this.provider,
    required this.label,
    this.subtitle,
    this.isOnline = false,
  });

  final String provider;
  final String label;
  final String? subtitle;
  final bool isOnline;

  factory PaymentGatewayOption.fromProvider(String provider) {
    return switch (provider.toLowerCase()) {
      'cod' => const PaymentGatewayOption(
          provider: 'cod',
          label: 'Pay on Delivery',
          subtitle: 'Cash or UPI at doorstep',
          isOnline: false,
        ),
      'upi' => const PaymentGatewayOption(
          provider: 'upi',
          label: 'UPI Instant Pay',
          subtitle: 'GPay, PhonePe, Paytm',
          isOnline: true,
        ),
      'razorpay' => const PaymentGatewayOption(
          provider: 'razorpay',
          label: 'UPI / Cards / NetBanking',
          subtitle: 'GPay, PhonePe, Cards via Razorpay',
          isOnline: true,
        ),
      'phonepe' => const PaymentGatewayOption(
          provider: 'phonepe',
          label: 'PhonePe UPI',
          subtitle: 'Fast 1-tap UPI payment',
          isOnline: true,
        ),
      'paytm' => const PaymentGatewayOption(
          provider: 'paytm',
          label: 'Paytm UPI & Wallet',
          subtitle: 'Pay with Paytm balance or UPI',
          isOnline: true,
        ),
      'stripe' => const PaymentGatewayOption(
          provider: 'stripe',
          label: 'Credit / Debit Card',
          subtitle: 'Visa, Mastercard, RuPay via Stripe',
          isOnline: true,
        ),
      _ => PaymentGatewayOption(
          provider: provider,
          label: provider.toUpperCase(),
          subtitle: 'Online payment',
          isOnline: provider.toLowerCase() != 'cod',
        ),
    };
  }
}

class OrderLineSummary {
  const OrderLineSummary({
    required this.id,
    required this.name,
    required this.qty,
    required this.unitPricePaise,
    required this.totalPaise,
    this.storeItemId,
    this.unitShort,
    this.imageUrl,
  });

  final String id;
  final String? storeItemId;
  final String name;
  final double qty;
  final int unitPricePaise;
  final int totalPaise;
  final String? unitShort;
  final String? imageUrl;

  factory OrderLineSummary.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final qty = _asDouble(json['qty']) ?? 1.0;
    final unit = _asInt(json['unit_price_paise']) ?? 0;
    return OrderLineSummary(
      id: _asStr(json['id']) ?? 'line',
      storeItemId: _asStr(json['store_item_id']),
      name: _asStr(json['name']) ?? _asStr(json['name_snapshot']) ?? 'Item',
      qty: qty,
      unitPricePaise: unit,
      totalPaise: _asInt(json['total_paise']) ?? (unit * qty).round(),
      unitShort: _asStr(json['unit_short']) ?? _asStr(json['variant_label']),
      imageUrl: resolveMediaUrl(
        _asStr(json['image_url']) ?? _asStr(json['image']),
        baseUrl,
      ),
    );
  }
}

class OrderTimelineEvent {
  const OrderTimelineEvent({
    required this.status,
    required this.label,
    this.timestamp,
    this.completed = false,
    this.isCurrent = false,
  });

  final String status;
  final String label;
  final String? timestamp;
  final bool completed;
  final bool isCurrent;

  factory OrderTimelineEvent.fromJson(Map<String, dynamic> json) {
    final st = _asStr(json['to_status']) ?? _asStr(json['status']) ?? 'placed';
    return OrderTimelineEvent(
      status: st,
      label: _asStr(json['label']) ?? _humanStatus(st),
      timestamp: _asStr(json['created_at']) ?? _asStr(json['timestamp']),
      completed: true,
    );
  }
}

const Set<String> _kDeliveredStatuses = {
  'delivered',
  'completed',
  'picked_up',
};

const Set<String> _kCancelledOrFailedStatuses = {
  'cancelled',
  'rejected',
  'voided',
  'delivery_failed',
  'failed',
  'expired',
};

const Set<String> _kPaidPaymentStatuses = {
  'paid',
  'captured',
  'succeeded',
};

bool isOrderStatusDelivered(String raw) =>
    _kDeliveredStatuses.contains(raw.trim().toLowerCase());

bool isOrderStatusCancelledOrFailed(String raw, {String? deliveryStatus}) {
  final s = raw.trim().toLowerCase();
  final ds = deliveryStatus?.trim().toLowerCase();
  if (ds == 'failed' || ds == 'delivery_failed') return true;
  return _kCancelledOrFailedStatuses.contains(s);
}

bool isOrderStatusTerminal(String raw, {String? deliveryStatus}) {
  final s = raw.trim().toLowerCase();
  return _kDeliveredStatuses.contains(s) ||
      isOrderStatusCancelledOrFailed(s, deliveryStatus: deliveryStatus);
}

bool isPaymentStatusPaid(String raw) =>
    _kPaidPaymentStatuses.contains(raw.trim().toLowerCase());

/// Unified 5-step progress index matching Storefront 1:1:
/// -1 = terminal negative (`cancelled` / `rejected` / `voided` / `delivery_failed` / `expired`)
///  0 = Placed (`awaiting_payment` / `placed` / `pending`)
///  1 = Confirmed (`accepted` / `confirmed`)
///  2 = Packing (`packing` / `picking` / `preparing` / `packed` / `ready` / `ready_for_pickup` / `partner_assigned`)
///  3 = On the way (`out_for_delivery` / `dispatched` / `in_transit` / `arrived`)
///  4 = Delivered (`delivered` / `completed` / `picked_up`)
int resolveOrderStageIndex(String rawStatus, {String? deliveryStatus}) {
  final s = rawStatus.trim().toLowerCase();
  final ds = deliveryStatus?.trim().toLowerCase();
  if (isOrderStatusCancelledOrFailed(s, deliveryStatus: ds)) {
    return -1;
  }
  if (_kDeliveredStatuses.contains(s)) {
    return 4;
  }
  if (s == 'out_for_delivery' ||
      s == 'dispatched' ||
      s == 'in_transit' ||
      s == 'arrived' ||
      ds == 'out_for_delivery' ||
      ds == 'arrived') {
    return 3;
  }
  if (s == 'picking' ||
      s == 'packing' ||
      s == 'preparing' ||
      s == 'packed' ||
      s == 'ready' ||
      s == 'ready_for_pickup' ||
      s == 'partner_assigned' ||
      s == 'assigned' ||
      ds == 'partner_assigned' ||
      ds == 'assigned') {
    return 2;
  }
  if (s == 'accepted' || s == 'confirmed') {
    return 1;
  }
  return 0;
}

String _humanStatus(String raw, {String? deliveryStatus}) {
  final s = raw.trim().toLowerCase();
  final ds = deliveryStatus?.trim().toLowerCase();
  if (s == 'delivery_failed' || ds == 'failed' || ds == 'delivery_failed') {
    return 'Delivery Failed';
  }
  if (s == 'expired') {
    return 'Order Expired';
  }
  if (ds == 'arrived' && !isOrderStatusTerminal(s, deliveryStatus: ds)) {
    return 'Rider Arrived';
  }
  return switch (s) {
    'awaiting_payment' => 'Awaiting Payment',
    'pending' || 'placed' => 'Order Placed',
    'confirmed' || 'accepted' => 'Order Confirmed',
    'picking' || 'packing' || 'preparing' || 'packed' => 'Packing your items',
    'ready' => 'Ready for Dispatch',
    'ready_for_pickup' => 'Ready for Pickup',
    'partner_assigned' || 'assigned' => 'Partner Assigned',
    'dispatched' || 'out_for_delivery' || 'in_transit' => 'On the way',
    'arrived' => 'Rider Arrived',
    'picked_up' => 'Picked Up',
    'delivered' || 'completed' => 'Delivered',
    'delivery_failed' || 'failed' => 'Delivery Failed',
    'expired' => 'Order Expired',
    'rejected' => 'Order Declined',
    'cancelled' || 'voided' => 'Cancelled',
    _ => s.replaceAll('_', ' ').toUpperCase(),
  };
}

class OrderSummary {
  const OrderSummary({
    required this.id,
    required this.number,
    required this.storeName,
    required this.storeSlug,
    required this.status,
    required this.totalPaise,
    this.deliveryStatus,
    this.tokenDisplay,
    this.storeId,
    this.storeLogoUrl,
    this.fulfillment = 'delivery',
    this.subtotalPaise = 0,
    this.deliveryFeePaise = 0,
    this.discountPaise = 0,
    this.itemCount = 1,
    this.paymentMethod = 'cod',
    this.paymentStatus = 'pending',
    this.createdAt,
    this.deliveredAt,
    this.driverName,
    this.deliveryAddress,
    this.estimatedDeliveryLabel,
    this.deliveryOtp,
    this.trackingToken,
    this.invoiceUrl,
    this.lines = const [],
    this.returnStatus,
  });

  final String id;
  final String number;
  final String? tokenDisplay;
  final String? storeId;
  final String storeSlug;
  final String storeName;
  final String? storeLogoUrl;
  final String status;
  final String? deliveryStatus;
  final String fulfillment;
  final int totalPaise;
  final int subtotalPaise;
  final int deliveryFeePaise;
  final int discountPaise;
  final int itemCount;
  final String paymentMethod;
  final String paymentStatus;
  final String? createdAt;
  final String? deliveredAt;
  final String? driverName;
  final String? deliveryAddress;
  final String? estimatedDeliveryLabel;
  final String? deliveryOtp;
  final String? trackingToken;
  final String? invoiceUrl;
  final List<OrderLineSummary> lines;
  final String? returnStatus;

  bool get isTerminal =>
      isOrderStatusTerminal(status, deliveryStatus: deliveryStatus);

  bool get isActive => !isTerminal;

  bool get isDelivered => isOrderStatusDelivered(status);

  bool get isCancelledOrFailed =>
      isOrderStatusCancelledOrFailed(status, deliveryStatus: deliveryStatus);

  bool get isPaid => isPaymentStatusPaid(paymentStatus);

  bool get isPlaced => status.trim().toLowerCase() == 'placed';

  bool get isAccepted {
    final s = status.trim().toLowerCase();
    return s == 'accepted' || s == 'confirmed';
  }

  /// True while the order is awaiting store packing (`placed` or auto-confirmed `accepted`)
  /// so shoppers see the Store Support cancellation guidance cleanly.
  bool get canContactCancelSupport => isPlaced || isAccepted;

  bool get hasReturn => returnStatus != null && returnStatus!.isNotEmpty;

  DateTime? get createdAtDateTime => parseServerDateTime(createdAt);
  DateTime? get deliveredAtDateTime => parseServerDateTime(deliveredAt);

  String get displayStatus =>
      _humanStatus(status, deliveryStatus: deliveryStatus);
  String get statusLabel => displayStatus;

  int get stageIndex =>
      resolveOrderStageIndex(status, deliveryStatus: deliveryStatus);

  factory OrderSummary.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final store = _asMap(json['store']);
    final rawLines = (json['lines'] ?? json['items']) as List? ?? const [];
    final lines = rawLines
        .map((e) => OrderLineSummary.fromJson(_asMap(e), baseUrl: baseUrl))
        .toList();
    final count = _asInt(json['item_count']) ??
        _asInt(json['items_count']) ??
        (lines.isEmpty ? 1 : lines.fold<int>(0, (s, l) => s + l.qty.ceil()));

    return OrderSummary(
      id: _asStr(json['id']) ?? _asStr(json['order_id']) ?? 'ord',
      number: _asStr(json['number']) ?? _asStr(json['order_number']) ?? 'ORD-000',
      tokenDisplay: _asStr(json['token_display']) ?? _asStr(json['token_number']),
      storeId: _asStr(json['store_id']) ?? _asStr(store['id']),
      storeSlug: _asStr(json['store_slug']) ?? _asStr(store['slug']) ?? 'store',
      storeName: _asStr(json['store_name']) ?? _asStr(store['name']) ?? 'Local Store',
      storeLogoUrl: resolveMediaUrl(
        _asStr(json['store_logo_url']) ?? _asStr(store['logo_url']),
        baseUrl,
      ),
      status: _asStr(json['status']) ?? 'placed',
      deliveryStatus: _asStr(json['delivery_status']),
      fulfillment: _asStr(json['fulfillment']) ?? 'delivery',
      totalPaise: _asInt(json['total_paise']) ?? 0,
      subtotalPaise: _asInt(json['subtotal_paise']) ?? _asInt(json['total_paise']) ?? 0,
      deliveryFeePaise: _asInt(json['delivery_fee_paise']) ?? 0,
      discountPaise: _asInt(json['discount_paise']) ?? 0,
      itemCount: count,
      paymentMethod: _asStr(json['payment_method']) ?? 'cod',
      paymentStatus: _asStr(json['payment_status']) ?? 'pending',
      createdAt: _asStr(json['created_at']),
      deliveredAt: _asStr(json['delivered_at']),
      driverName: _asStr(json['delivery_staff_name']) ?? _asStr(json['driver_name']),
      deliveryAddress: _asStr(json['delivery_address']) ?? _asStr(json['address_line']),
      estimatedDeliveryLabel: _asStr(json['estimated_delivery_label']),
      deliveryOtp: _asStr(json['delivery_otp_hint']) ?? _asStr(json['delivery_otp']),
      trackingToken: _asStr(json['tracking_token']),
      invoiceUrl: resolveMediaUrl(_asStr(json['invoice_url']), baseUrl),
      lines: lines,
      returnStatus: _asStr(json['return_status']),
    );
  }

  OrderSummary copyWith({
    String? status,
    String? deliveryStatus,
    String? paymentStatus,
    String? trackingToken,
  }) {
    return OrderSummary(
      id: id,
      number: number,
      tokenDisplay: tokenDisplay,
      storeId: storeId,
      storeSlug: storeSlug,
      storeName: storeName,
      storeLogoUrl: storeLogoUrl,
      status: status ?? this.status,
      deliveryStatus: deliveryStatus ?? this.deliveryStatus,
      fulfillment: fulfillment,
      totalPaise: totalPaise,
      subtotalPaise: subtotalPaise,
      deliveryFeePaise: deliveryFeePaise,
      discountPaise: discountPaise,
      itemCount: itemCount,
      paymentMethod: paymentMethod,
      paymentStatus: paymentStatus ?? this.paymentStatus,
      createdAt: createdAt,
      deliveredAt: deliveredAt,
      driverName: driverName,
      deliveryAddress: deliveryAddress,
      estimatedDeliveryLabel: estimatedDeliveryLabel,
      deliveryOtp: deliveryOtp,
      trackingToken: trackingToken ?? this.trackingToken,
      invoiceUrl: invoiceUrl,
      lines: lines,
      returnStatus: returnStatus,
    );
  }
}

class CheckoutPaymentInfo {
  const CheckoutPaymentInfo({
    this.id,
    this.provider,
    this.mode,
    this.paymentUrl,
    this.upiIntentUrl,
    this.qrData,
    this.upiUris = const {},
    this.razorpayOrderId,
    this.keyId,
    this.amountPaise,
    this.trackingToken,
    this.payeeName,
    this.vpa,
    this.transactionId,
    this.redirectForm,
  });

  final String? id;
  final String? provider;
  final String? mode;
  final String? paymentUrl;
  final String? upiIntentUrl;
  final String? qrData;
  final Map<String, String> upiUris;
  final String? razorpayOrderId;
  final String? keyId;
  final int? amountPaise;
  final String? trackingToken;
  final String? payeeName;
  final String? vpa;
  final String? transactionId;
  final Map<String, dynamic>? redirectForm;

  /// Returns a direct UPI intent deep-link URL when `upiIntentUrl` or `qrData`
  /// uses a native UPI scheme (`upi://`, `phonepe://`, `tez://`, `paytmmp://`, etc.).
  String? get resolvedDirectUpiUrl {
    final intent = upiIntentUrl?.trim();
    if (intent != null && isUpiDeepLinkUrl(intent)) return intent;
    final qr = qrData?.trim();
    if (qr != null && isUpiDeepLinkUrl(qr)) return qr;
    final url = paymentUrl?.trim();
    if (url != null && isUpiDeepLinkUrl(url)) return url;
    return null;
  }

  bool get hasDirectUpiIntent => resolvedDirectUpiUrl != null;

  bool get hasRazorpayCheckout =>
      (razorpayOrderId != null && razorpayOrderId!.isNotEmpty) &&
      (keyId != null && keyId!.isNotEmpty);

  bool get hasHostedWebViewUrl {
    final url = paymentUrl?.trim();
    return url != null &&
        (url.startsWith('http://') || url.startsWith('https://'));
  }

  bool get hasRedirectForm =>
      redirectForm != null &&
      (_asStr(redirectForm!['action'])?.isNotEmpty ?? false);

  bool get hasActionablePayment =>
      hasDirectUpiIntent ||
      hasHostedWebViewUrl ||
      hasRazorpayCheckout ||
      hasRedirectForm;

  factory CheckoutPaymentInfo.fromJson(
    Map<String, dynamic> json, {
    String? fallbackTrackingToken,
    int? fallbackAmountPaise,
  }) {
    final rawUris = _asMap(json['upi_uris']);
    final upiUris = <String, String>{};
    rawUris.forEach((k, v) {
      final s = _asStr(v);
      if (s != null) {
        upiUris[k.toLowerCase()] = s;
      }
    });
    final provider = _asStr(json['provider'])?.toLowerCase();
    final redirectForm = json['redirect_form'] is Map
        ? Map<String, dynamic>.from(json['redirect_form'] as Map)
        : null;

    return CheckoutPaymentInfo(
      id: _asStr(json['id']) ?? _asStr(json['payment_id']),
      provider: provider,
      mode: _asStr(json['mode']),
      paymentUrl: _asStr(json['payment_url']) ??
          _asStr(json['checkout_url']) ??
          _asStr(json['redirect_url']),
      upiIntentUrl: _asStr(json['upi_intent_url']) ?? _asStr(json['app_url']),
      qrData: _asStr(json['qr_data']) ?? _asStr(json['qr_string']),
      upiUris: upiUris,
      razorpayOrderId: _asStr(json['razorpay_order_id']) ??
          (provider == 'razorpay' ? _asStr(json['provider_order_id']) : null),
      keyId: _asStr(json['key_id']) ?? _asStr(json['razorpay_key_id']),
      amountPaise: _asInt(json['amount_paise']) ?? fallbackAmountPaise,
      trackingToken: _asStr(json['tracking_token']) ?? fallbackTrackingToken,
      payeeName: _asStr(json['payee_name']) ?? _asStr(json['merchant_name']),
      vpa: _asStr(json['vpa']),
      transactionId:
          _asStr(json['transaction_id']) ?? _asStr(json['gateway_order_id']),
      redirectForm: redirectForm,
    );
  }
}

class CheckoutResult {
  const CheckoutResult({
    required this.order,
    this.paymentRequired = false,
    this.paymentUrl,
    this.gatewayOrderId,
    this.payment,
    this.trackingToken,
    this.giftCardDiscountPaise = 0,
    this.payableTotalPaise,
  });

  final OrderSummary order;
  final bool paymentRequired;
  final String? paymentUrl;
  final String? gatewayOrderId;
  final CheckoutPaymentInfo? payment;
  final String? trackingToken;
  final int giftCardDiscountPaise;
  final int? payableTotalPaise;

  String? get effectiveTrackingToken =>
      trackingToken ?? payment?.trackingToken ?? order.trackingToken;

  String? get effectiveProvider =>
      payment?.provider ?? order.paymentMethod;

  int get effectiveAmountPaise =>
      payment?.amountPaise ??
      payableTotalPaise ??
      (order.totalPaise - giftCardDiscountPaise).clamp(0, 1 << 30);

  bool get isFullyCoveredByGiftCard =>
      giftCardDiscountPaise > 0 && effectiveAmountPaise <= 0;
}

class PaymentStatusResult {
  const PaymentStatusResult({
    required this.paid,
    required this.status,
    this.cancelled = false,
    this.method,
    this.failureCode,
    this.failureReason,
    this.orderNumber,
    this.totalPaise,
  });

  final bool paid;
  final String status;
  final bool cancelled;
  final String? method;
  final String? failureCode;
  final String? failureReason;
  final String? orderNumber;
  final int? totalPaise;

  bool get isCapturedOrPaid {
    if (paid) return true;
    return isPaymentStatusPaid(status);
  }

  bool get isFailed {
    if (cancelled && !isCapturedOrPaid) return true;
    final lower = status.toLowerCase();
    return lower == 'failed' || lower == 'cancelled' || lower == 'expired';
  }

  factory PaymentStatusResult.fromJson(Map<String, dynamic> json) {
    final statusStr = _asStr(json['payment_status']) ??
        _asStr(json['status']) ??
        'pending';
    final isPaid = _asBool(json['paid'], fallback: false) ||
        isPaymentStatusPaid(statusStr);
    final isCancelled = _asBool(json['cancelled'], fallback: false);
    return PaymentStatusResult(
      paid: isPaid,
      status: statusStr,
      cancelled: isCancelled,
      method: _asStr(json['method']) ?? _asStr(json['provider']),
      failureCode: _asStr(json['failure_code']),
      failureReason: _asStr(json['failure_reason']) ?? _asStr(json['message']),
      orderNumber: _asStr(json['number']) ?? _asStr(json['order_number']),
      totalPaise: _asInt(json['total_paise']),
    );
  }
}

class LiveOrderTrack {
  const LiveOrderTrack({
    required this.orderNumber,
    required this.status,
    required this.totalPaise,
    required this.storeName,
    required this.storeSlug,
    this.orderId,
    this.tokenDisplay,
    this.deliveryStatus,
    this.fulfillment = 'delivery',
    this.subtotalPaise = 0,
    this.deliveryFeePaise = 0,
    this.discountPaise = 0,
    this.itemCount = 1,
    this.paymentMethod = 'cod',
    this.paymentStatus = 'pending',
    this.estimatedDeliveryLabel,
    this.etaMinutes,
    this.deliveryOtp,
    this.driverName,
    this.driverPhone,
    this.driverVehicleType,
    this.driverVehicleNumber,
    this.driverLat,
    this.driverLng,
    this.customerAddress,
    this.customerLat,
    this.customerLng,
    this.storePhone,
    this.storeAddress,
    this.storeLat,
    this.storeLng,
    this.showLiveMap = true,
    this.maskedCallingEnabled = false,
    bool? canCallDriver,
    this.invoiceUrl,
    this.lines = const [],
    this.timeline = const [],
  }) : canCallDriver = canCallDriver ??
            (maskedCallingEnabled ||
                (driverPhone != null && driverPhone != ''));

  final String? orderId;
  final String orderNumber;
  final String? tokenDisplay;
  final String status;
  final String? deliveryStatus;
  final String fulfillment;
  final int subtotalPaise;
  final int deliveryFeePaise;
  final int discountPaise;
  final int totalPaise;
  final int itemCount;
  final String paymentMethod;
  final String paymentStatus;
  final String? estimatedDeliveryLabel;
  final int? etaMinutes;
  final String? deliveryOtp;
  final String? driverName;
  final String? driverPhone;
  final String? driverVehicleType;
  final String? driverVehicleNumber;
  final double? driverLat;
  final double? driverLng;
  final String? customerAddress;
  final double? customerLat;
  final double? customerLng;
  final String storeName;
  final String storeSlug;
  final String? storePhone;
  final String? storeAddress;
  final double? storeLat;
  final double? storeLng;
  final bool showLiveMap;
  final bool maskedCallingEnabled;
  final bool canCallDriver;
  final String? invoiceUrl;
  final List<OrderLineSummary> lines;
  final List<OrderTimelineEvent> timeline;

  bool get isTerminal =>
      isOrderStatusTerminal(status, deliveryStatus: deliveryStatus);
  bool get isActive => !isTerminal;
  bool get isDelivered => isOrderStatusDelivered(status);
  bool get isCancelledOrFailed =>
      isOrderStatusCancelledOrFailed(status, deliveryStatus: deliveryStatus);
  bool get isPaid => isPaymentStatusPaid(paymentStatus);
  bool get isPlaced => status.trim().toLowerCase() == 'placed';
  bool get isAccepted {
    final s = status.trim().toLowerCase();
    return s == 'accepted' || s == 'confirmed';
  }
  bool get canContactCancelSupport => isPlaced || isAccepted;

  bool get shouldUseMaskedCalling =>
      maskedCallingEnabled ||
      (canCallDriver &&
          (driverPhone == null ||
              driverPhone!.isEmpty ||
              driverPhone!.contains('*')));

  String get displayStatus =>
      _humanStatus(status, deliveryStatus: deliveryStatus);

  int get stageIndex =>
      resolveOrderStageIndex(status, deliveryStatus: deliveryStatus);

  factory LiveOrderTrack.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final store = _asMap(json['store']);
    final rawLines = (json['lines'] as List?) ?? const [];
    final lines = rawLines
        .map((e) => OrderLineSummary.fromJson(_asMap(e), baseUrl: baseUrl))
        .toList();
    final rawTimeline = (json['timeline'] as List?) ?? const [];
    final timeline = rawTimeline.map((e) => OrderTimelineEvent.fromJson(_asMap(e))).toList();
    final totalQty = lines.isEmpty
        ? (_asInt(json['item_count']) ?? 1)
        : lines.fold<int>(0, (s, l) => s + l.qty.ceil());

    final bool liveMapEnabled = store.containsKey('show_tracking_live_map')
        ? _asBool(store['show_tracking_live_map'], fallback: true)
        : (store.containsKey('show_live_map')
            ? _asBool(store['show_live_map'], fallback: true)
            : _asBool(
                json['show_tracking_live_map'] ?? json['show_live_map'],
                fallback: true,
              ));

    final addrSnap = _asMap(json['address_snapshot']);
    final snapAddressParts = [
      _asStr(addrSnap['address']) ?? _asStr(addrSnap['line1']),
      _asStr(addrSnap['landmark']),
      _asStr(addrSnap['city']),
      _asStr(addrSnap['pincode']),
    ].whereType<String>().where((s) => s.isNotEmpty).toList();
    final resolvedCustomerAddress = _asStr(json['delivery_address']) ??
        _asStr(json['address_line']) ??
        (snapAddressParts.isNotEmpty ? snapAddressParts.join(', ') : null);
    final rawStatus = _asStr(json['status']) ?? 'placed';
    final rawDeliveryStatus = _asStr(json['delivery_status']);
    final parsedDriverName =
        _asStr(json['delivery_staff_name']) ?? _asStr(json['driver_name']);
    final parsedDriverPhone =
        _asStr(json['delivery_staff_phone']) ?? _asStr(json['driver_phone']);
    final maskedCalling = _asBool(
      json['masked_calling_enabled'] ?? store['masked_calling_enabled'],
      fallback: false,
    );
    final canCallDriver = json.containsKey('can_call_driver')
        ? _asBool(json['can_call_driver'], fallback: false)
        : (maskedCalling
            ? (!isOrderStatusTerminal(
                    rawStatus,
                    deliveryStatus: rawDeliveryStatus,
                  ) &&
                parsedDriverName != null)
            : (parsedDriverPhone != null && parsedDriverPhone.isNotEmpty));

    return LiveOrderTrack(
      orderId: _asStr(json['id']),
      orderNumber: _asStr(json['number']) ?? _asStr(json['order_number']) ?? 'ORD-000',
      tokenDisplay: _asStr(json['token_display']) ?? _asStr(json['token_number']),
      status: rawStatus,
      deliveryStatus: _asStr(json['delivery_status']),
      fulfillment: _asStr(json['fulfillment']) ?? 'delivery',
      subtotalPaise: _asInt(json['subtotal_paise']) ?? 0,
      deliveryFeePaise: _asInt(json['delivery_fee_paise']) ?? 0,
      discountPaise: _asInt(json['discount_paise']) ?? 0,
      totalPaise: _asInt(json['total_paise']) ?? 0,
      itemCount: totalQty,
      paymentMethod: _asStr(json['payment_method']) ?? 'cod',
      paymentStatus: _asStr(json['payment_status']) ?? 'pending',
      estimatedDeliveryLabel: _asStr(json['estimated_delivery_label']) ??
          _asStr(addrSnap['estimated_delivery_label']),
      etaMinutes: _asInt(json['eta_minutes']),
      deliveryOtp: _asStr(json['delivery_otp_hint']) ?? _asStr(json['delivery_otp']),
      driverName: parsedDriverName,
      driverPhone: parsedDriverPhone,
      driverVehicleType: _asStr(json['delivery_vehicle_type']),
      driverVehicleNumber: _asStr(json['delivery_vehicle_number']),
      driverLat: _asDouble(json['driver_lat']),
      driverLng: _asDouble(json['driver_lng']),
      customerAddress: resolvedCustomerAddress,
      customerLat: _asDouble(json['latitude']) ?? _asDouble(json['customer_lat']),
      customerLng: _asDouble(json['longitude']) ?? _asDouble(json['customer_lng']),
      storeName: _asStr(store['name']) ?? _asStr(json['store_name']) ?? 'Store',
      storeSlug: _asStr(store['slug']) ?? _asStr(json['store_slug']) ?? 'store',
      storePhone: _asStr(store['phone']),
      storeAddress: _asStr(store['address']),
      storeLat: _asDouble(store['lat']),
      storeLng: _asDouble(store['lng']),
      showLiveMap: liveMapEnabled,
      maskedCallingEnabled: maskedCalling,
      canCallDriver: canCallDriver,
      invoiceUrl: resolveMediaUrl(_asStr(json['invoice_url']), baseUrl),
      lines: lines,
      timeline: timeline,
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
      mode: (_asStr(json['mode']) ?? 'direct').toLowerCase(),
      status: (_asStr(json['status']) ?? 'ready').toLowerCase(),
      brandCallerId: _asStr(json['brand_caller_id']),
      virtualNumber: _asStr(json['virtual_number']),
      fallbackPhone: _asStr(json['fallback_phone']),
      message: _asStr(json['message']) ?? '',
    );
  }
}

class OrderChatMessage {
  const OrderChatMessage({
    required this.id,
    required this.senderRole,
    required this.body,
    this.senderName,
    this.createdAt,
  });

  final String id;
  final String senderRole;
  final String? senderName;
  final String body;
  final String? createdAt;

  bool get isFromCustomer =>
      senderRole.toLowerCase() == 'customer' || senderRole.toLowerCase() == 'shopper';

  DateTime? get createdAtDateTime => parseServerDateTime(createdAt);

  factory OrderChatMessage.fromJson(Map<String, dynamic> json) {
    return OrderChatMessage(
      id: _asStr(json['id']) ?? '${DateTime.now().microsecondsSinceEpoch}',
      senderRole: _asStr(json['sender_role']) ?? _asStr(json['sender']) ?? 'store',
      senderName: _asStr(json['sender_name']),
      body: _asStr(json['message']) ?? _asStr(json['body']) ?? '',
      createdAt: _asStr(json['created_at']),
    );
  }
}

class StoreRewardsCard {
  const StoreRewardsCard({
    required this.storeName,
    required this.storeSlug,
    this.storeId,
    this.points = 0,
    this.pointsValuePaise = 0,
    this.tierName,
    this.enrolled = true,
  });

  final String? storeId;
  final String storeSlug;
  final String storeName;
  final int points;
  final int pointsValuePaise;
  final String? tierName;
  final bool enrolled;

  factory StoreRewardsCard.fromJson(Map<String, dynamic> json) {
    return StoreRewardsCard(
      storeId: _asStr(json['store_id']),
      storeSlug: _asStr(json['store_slug']) ?? 'store',
      storeName: _asStr(json['store_name']) ?? 'Store',
      points: _asInt(json['points']) ?? _asInt(json['points_balance']) ?? 0,
      pointsValuePaise: _asInt(json['points_value_paise']) ?? 0,
      tierName: _asStr(json['tier_name']),
      enrolled: _asBool(json['enrolled'], fallback: true),
    );
  }
}

class RewardsSummary {
  const RewardsSummary({
    this.totalPoints = 0,
    this.stores = const [],
  });

  final int totalPoints;
  final List<StoreRewardsCard> stores;

  factory RewardsSummary.fromJson(Map<String, dynamic> json) {
    final rawStores = (json['stores'] ?? json['per_store'] ?? json['programs']) as List? ?? const [];
    final stores = rawStores.map((e) => StoreRewardsCard.fromJson(_asMap(e))).toList();
    return RewardsSummary(
      totalPoints: _asInt(json['total_points']) ??
          stores.fold<int>(0, (s, r) => s + r.points),
      stores: stores,
    );
  }
}

class SupportCategory {
  const SupportCategory({
    required this.id,
    required this.name,
    this.description,
  });

  final String id;
  final String name;
  final String? description;

  factory SupportCategory.fromJson(Map<String, dynamic> json) {
    final name = _asStr(json['label']) ?? _asStr(json['name']) ?? 'General Help';
    return SupportCategory(
      id: _asStr(json['key']) ??
          _asStr(json['id']) ??
          _asStr(json['slug']) ??
          name.toLowerCase(),
      name: name,
      description: _asStr(json['description']),
    );
  }
}

class SupportTicket {
  const SupportTicket({
    required this.id,
    required this.ticketNumber,
    required this.subject,
    required this.status,
    this.category,
    this.createdAt,
    this.lastMessage,
  });

  final String id;
  final String ticketNumber;
  final String subject;
  final String? category;
  final String status;
  final String? createdAt;
  final String? lastMessage;

  factory SupportTicket.fromJson(Map<String, dynamic> json) {
    return SupportTicket(
      id: _asStr(json['id']) ?? 'ticket',
      ticketNumber: _asStr(json['ticket_number']) ?? _asStr(json['number']) ?? 'TKT-001',
      subject: _asStr(json['subject']) ?? 'Support Request',
      category: _asStr(json['category']),
      status: _asStr(json['status']) ?? 'open',
      createdAt: _asStr(json['created_at']),
      lastMessage: _asStr(json['last_message_preview']) ??
          _asStr(json['last_message']) ??
          _asStr(json['message']),
    );
  }
}

class DeletionRequestStatus {
  const DeletionRequestStatus({
    this.pending = false,
    this.requestedAt,
    this.scheduledFor,
    this.blockers = const [],
    this.canRequest = true,
  });

  final bool pending;
  final String? requestedAt;
  final String? scheduledFor;
  final List<String> blockers;
  final bool canRequest;

  factory DeletionRequestStatus.fromJson(Map<String, dynamic> json) {
    final req = _asMap(json['request'] ?? json['deletion_request']);
    final blockers = _asStringList(json['blockers']);
    final pending = _asBool(json['pending']) ||
        _asBool(req['pending']) ||
        _asStr(json['status']) == 'pending' ||
        _asStr(req['status']) == 'pending';
    return DeletionRequestStatus(
      pending: pending,
      requestedAt: _asStr(json['requested_at']) ?? _asStr(req['requested_at']),
      scheduledFor: _asStr(json['scheduled_for']) ?? _asStr(req['scheduled_for']),
      blockers: blockers,
      canRequest: _asBool(json['can_request'], fallback: blockers.isEmpty && !pending),
    );
  }
}

/// Public AI & Voice Agent readiness status from `GET /api/v1/public/ai/status`.
class AiPublicStatus {
  const AiPublicStatus({
    required this.ready,
    required this.voiceAgentEnabled,
    this.message,
  });

  final bool ready;
  final bool voiceAgentEnabled;
  final String? message;

  bool get voiceAgentReady => ready && voiceAgentEnabled;

  factory AiPublicStatus.fromJson(Map<String, dynamic> json) {
    final isReady = _asBool(json['ready'] ?? json['ai_ready'], fallback: false);
    final voiceEnabled = _asBool(
      json['voice_agent_enabled'],
      fallback: isReady,
    );
    return AiPublicStatus(
      ready: isReady,
      voiceAgentEnabled: voiceEnabled,
      message: _asStr(json['message']),
    );
  }
}

/// Structured storefront action returned by `POST /api/v1/public/stores/{slug}/voice-agent`.
class VoiceAction {
  const VoiceAction({
    required this.type,
    this.query,
    this.category,
    this.productId,
    this.itemName,
    this.qty = 1,
    this.orderNumber,
  });

  final String type;
  final String? query;
  final String? category;
  final String? productId;
  final String? itemName;
  final int qty;
  final String? orderNumber;

  factory VoiceAction.fromJson(Map<String, dynamic> json) {
    return VoiceAction(
      type: _asStr(json['type'])?.toLowerCase() ?? 'unknown',
      query: _asStr(json['query']),
      category: _asStr(json['category']),
      productId: _asStr(json['product_id']) ?? _asStr(json['store_item_id']),
      itemName: _asStr(json['item_name']),
      qty: (_asInt(json['qty']) ?? 1).clamp(1, 99),
      orderNumber: _asStr(json['order_number']),
    );
  }
}

/// Matched catalog product returned by the Voice Shopping Agent.
class VoiceMatchedProduct {
  const VoiceMatchedProduct({
    required this.id,
    required this.name,
    this.pricePaise,
    this.mrpPaise,
    this.category,
    this.imageUrl,
  });

  final String id;
  final String name;
  final int? pricePaise;
  final int? mrpPaise;
  final String? category;
  final String? imageUrl;

  factory VoiceMatchedProduct.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    return VoiceMatchedProduct(
      id: _asStr(json['id']) ?? _asStr(json['store_item_id']) ?? 'voice_item',
      name: _asStr(json['name']) ?? 'Product',
      pricePaise: _asInt(json['price_paise']) ?? _asInt(json['selling_price_paise']),
      mrpPaise: _asInt(json['mrp_paise']),
      category: _asStr(json['category']),
      imageUrl: resolveMediaUrl(
        _asStr(json['image_url']) ?? _asStr(json['image']),
        baseUrl,
      ),
    );
  }
}

/// Full reply from `POST /api/v1/public/stores/{slug}/voice-agent`.
class VoiceAgentReply {
  const VoiceAgentReply({
    required this.reply,
    this.spokenReply,
    this.actions = const [],
    this.matchedProducts = const [],
  });

  final String reply;
  final String? spokenReply;
  final List<VoiceAction> actions;
  final List<VoiceMatchedProduct> matchedProducts;

  factory VoiceAgentReply.fromJson(
    Map<String, dynamic> json, {
    String? baseUrl,
  }) {
    final rawActions = (json['actions'] as List?) ?? const [];
    final rawProducts = (json['matched_products'] as List?) ?? const [];
    final spoken = _asStr(json['spoken_reply']);
    final replyText = _asStr(json['reply']) ?? spoken ?? 'Done.';
    return VoiceAgentReply(
      reply: replyText,
      spokenReply: spoken,
      actions: rawActions.map((e) => VoiceAction.fromJson(_asMap(e))).toList(),
      matchedProducts: rawProducts
          .map((e) => VoiceMatchedProduct.fromJson(_asMap(e), baseUrl: baseUrl))
          .toList(),
    );
  }
}

/// Paginated catalog / search response preserving raw items & pagination metadata
/// so variant grouping and infinite scroll work across pages.
class PaginatedProducts {
  const PaginatedProducts({
    required this.items,
    this.rawItems = const [],
    this.currentPage = 1,
    this.lastPage = 1,
    this.total,
    this.hasMore = false,
  });

  final List<ProductItem> items;
  final List<ProductItem> rawItems;
  final int currentPage;
  final int lastPage;
  final int? total;
  final bool hasMore;
}

class ProductReviewItem {
  const ProductReviewItem({
    required this.id,
    required this.storeItemId,
    required this.reviewerName,
    this.isVerifiedPurchase = false,
    required this.rating,
    this.title,
    this.body,
    this.photoUrls = const [],
    this.merchantReply,
    this.merchantRepliedAt,
    this.helpfulCount = 0,
    this.createdAt,
  });

  final String id;
  final String storeItemId;
  final String reviewerName;
  final bool isVerifiedPurchase;
  final int rating;
  final String? title;
  final String? body;
  final List<String> photoUrls;
  final String? merchantReply;
  final String? merchantRepliedAt;
  final int helpfulCount;
  final String? createdAt;

  factory ProductReviewItem.fromJson(Map<String, dynamic> json) =>
      ProductReviewItem(
        id: _asStr(json['id']) ?? '',
        storeItemId: _asStr(json['store_item_id']) ?? '',
        reviewerName: _asStr(json['reviewer_name']) ??
            _asStr(json['customer_name']) ??
            'Verified Shopper',
        isVerifiedPurchase: _asBool(json['is_verified_purchase']),
        rating: (_asInt(json['rating']) ?? 5).clamp(1, 5),
        title: _asStr(json['title']),
        body: _asStr(json['body']),
        photoUrls: _asStringList(json['photo_urls']),
        merchantReply: _asStr(json['merchant_reply']),
        merchantRepliedAt: _asStr(json['merchant_replied_at']),
        helpfulCount: _asInt(json['helpful_count']) ?? 0,
        createdAt: _asStr(json['created_at']),
      );
}

class ProductReviewsPage {
  const ProductReviewsPage({
    this.avgRating = 0.0,
    this.reviewCount = 0,
    this.histogram = const {},
    this.reviews = const [],
    this.page = 1,
    this.lastPage = 1,
    this.total = 0,
  });

  final double avgRating;
  final int reviewCount;
  final Map<int, int> histogram;
  final List<ProductReviewItem> reviews;
  final int page;
  final int lastPage;
  final int total;

  factory ProductReviewsPage.fromJson(Map<String, dynamic> json) {
    final rawHist = _asMap(json['histogram']);
    final hist = <int, int>{};
    rawHist.forEach((k, v) {
      final star = int.tryParse(k);
      if (star != null) hist[star] = _asInt(v) ?? 0;
    });
    final rawReviews = json['reviews'] is List ? json['reviews'] as List : const [];
    final pag = _asMap(json['pagination']);
    return ProductReviewsPage(
      avgRating: _asDouble(json['avg_rating']) ?? 0.0,
      reviewCount: _asInt(json['review_count']) ?? rawReviews.length,
      histogram: hist,
      reviews: rawReviews
          .whereType<Map>()
          .map((e) => ProductReviewItem.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
      page: _asInt(pag['page']) ?? 1,
      lastPage: _asInt(pag['last_page']) ?? 1,
      total: _asInt(pag['total']) ?? rawReviews.length,
    );
  }
}

/// Backend-resolved cart recommendations payload including the matched rule's
/// dynamic display headline (`POST /api/v1/public/stores/{slug}/recommendations`).
class RecommendationsResult {
  const RecommendationsResult({
    this.items = const [],
    this.matchedHeadline,
    this.matchedRuleIds = const [],
  });

  final List<ProductItem> items;
  final String? matchedHeadline;
  final List<String> matchedRuleIds;
}
