import 'package:flutter/foundation.dart';
import '../core/formatters.dart';
import 'cfd_service_web.dart' if (dart.library.io) 'cfd_service_io.dart' as impl;

class CfdLineItem {
  final String id;
  final String name;
  final String sku;
  final int unitPricePaise;
  final double qty;
  final int lineTotalPaise;

  const CfdLineItem({
    required this.id,
    required this.name,
    required this.sku,
    required this.unitPricePaise,
    required this.qty,
    required this.lineTotalPaise,
  });

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'sku': sku,
        'unitPricePaise': unitPricePaise,
        'qty': qty,
        'lineTotalPaise': lineTotalPaise,
      };

  factory CfdLineItem.fromJson(Map<String, dynamic> j) => CfdLineItem(
        id: (j['id'] ?? '').toString(),
        name: (j['name'] ?? 'Item').toString(),
        sku: (j['sku'] ?? '').toString(),
        unitPricePaise: (j['unitPricePaise'] as num? ?? 0).round(),
        qty: (j['qty'] as num? ?? 1).toDouble(),
        lineTotalPaise: (j['lineTotalPaise'] as num? ?? 0).round(),
      );
}

/// Real-time payload synced between POS Counter and Customer Secondary Screen (`selfx_pos_cfd`).
class CfdPayload {
  final String storeName;
  final String? storeLogoUrl;
  final String storeTagline;
  final String? customerName;
  final List<CfdLineItem> items;
  final int subtotalPaise;
  final int taxPaise;
  final int discountPaise;
  final int tipPaise;
  final int totalPaise;
  final String status; // idle | scanning | payment | completed
  final String? paymentMethod;
  final String? invoiceNumber;
  final String? qrString; // ONLY real backend gateway QR string (never hardcoded mock!)
  final String? qrProvider;
  final int changeDuePaise;
  final bool taxEnabled;
  final String taxScope; // 'per_product' | 'global'
  final List<PosTaxBreakdownLine> taxBreakdown;

  const CfdPayload({
    this.storeName = 'SelfX Retail',
    this.storeLogoUrl,
    this.storeTagline = 'Customer Display Terminal',
    this.customerName,
    this.items = const [],
    this.subtotalPaise = 0,
    this.taxPaise = 0,
    this.discountPaise = 0,
    this.tipPaise = 0,
    this.totalPaise = 0,
    this.status = 'idle',
    this.paymentMethod,
    this.invoiceNumber,
    this.qrString,
    this.qrProvider,
    this.changeDuePaise = 0,
    this.taxEnabled = true,
    this.taxScope = 'per_product',
    this.taxBreakdown = const [],
  });

  Map<String, dynamic> toJson() => {
        'storeName': storeName,
        'storeLogoUrl': storeLogoUrl,
        'storeTagline': storeTagline,
        'customerName': customerName,
        'items': items.map((e) => e.toJson()).toList(),
        'subtotalPaise': subtotalPaise,
        'taxPaise': taxPaise,
        'discountPaise': discountPaise,
        'tipPaise': tipPaise,
        'totalPaise': totalPaise,
        'status': status,
        'paymentMethod': paymentMethod,
        'invoiceNumber': invoiceNumber,
        'qrString': qrString,
        'qrProvider': qrProvider,
        'changeDuePaise': changeDuePaise,
        'taxEnabled': taxEnabled,
        'taxScope': taxScope,
        'taxBreakdown': taxBreakdown.map((e) => e.toJson()).toList(),
      };

  factory CfdPayload.fromJson(Map<String, dynamic> j) => CfdPayload(
        storeName: (j['storeName'] ?? 'SelfX Retail').toString(),
        storeLogoUrl: j['storeLogoUrl']?.toString(),
        storeTagline: (j['storeTagline'] ?? 'Customer Display Terminal').toString(),
        customerName: j['customerName']?.toString(),
        items: (j['items'] as List? ?? const [])
            .map((e) => CfdLineItem.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList(),
        subtotalPaise: (j['subtotalPaise'] as num? ?? 0).round(),
        taxPaise: (j['taxPaise'] as num? ?? 0).round(),
        discountPaise: (j['discountPaise'] as num? ?? 0).round(),
        tipPaise: (j['tipPaise'] as num? ?? 0).round(),
        totalPaise: (j['totalPaise'] as num? ?? 0).round(),
        status: (j['status'] ?? 'idle').toString(),
        paymentMethod: j['paymentMethod']?.toString(),
        invoiceNumber: j['invoiceNumber']?.toString(),
        qrString: j['qrString']?.toString(),
        qrProvider: j['qrProvider']?.toString(),
        changeDuePaise: (j['changeDuePaise'] as num? ?? 0).round(),
        taxEnabled: j['taxEnabled'] != false,
        taxScope: (j['taxScope'] ?? 'per_product').toString() == 'global'
            ? 'global'
            : 'per_product',
        taxBreakdown: (j['taxBreakdown'] as List? ?? const [])
            .whereType<Map>()
            .map((e) => PosTaxBreakdownLine.fromJson(Map<String, dynamic>.from(e)))
            .toList(),
      );
}

class PosCfdService {
  static final PosCfdService instance = PosCfdService._();
  PosCfdService._();

  final ValueNotifier<CfdPayload> payload = ValueNotifier(const CfdPayload());
  final ValueNotifier<bool> windowActive = ValueNotifier(false);
  final ValueNotifier<bool> nativeSecondaryActive = ValueNotifier(false);

  void publish(CfdPayload next) {
    payload.value = next;
    impl.publishCfdImpl(next, onNativeShown: (shown) {
      nativeSecondaryActive.value = shown;
      if (shown) windowActive.value = true;
    });
  }

  void startListening() {
    impl.startListeningCfdImpl(payload);
  }

  bool get supportsSecondaryBrowserWindow => impl.supportsSecondaryBrowserWindow;

  bool openSecondaryWindow() {
    final opened = impl.openSecondaryWindowImpl();
    if (opened) windowActive.value = true;
    return opened;
  }

  /// Pushes the current [payload] to an attached Android secondary HDMI /
  /// presentation display (`CustomerPresentation`). Returns `true` if shown.
  Future<bool> showOnNativeSecondaryDisplay([CfdPayload? override]) async {
    final next = override ?? payload.value;
    payload.value = next;
    final shown = await impl.showOnNativeSecondaryDisplayImpl(next);
    nativeSecondaryActive.value = shown;
    if (shown) windowActive.value = true;
    return shown;
  }

  /// Dismisses the Android native secondary-screen Presentation if showing.
  Future<void> dismissNativeSecondaryDisplay() async {
    await impl.dismissNativeSecondaryDisplayImpl();
    nativeSecondaryActive.value = false;
  }

  void markInAppActive(bool active) {
    windowActive.value = active;
  }
}
