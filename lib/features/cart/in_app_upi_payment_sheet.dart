import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:uuid/uuid.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../data/user_api_client.dart';

enum InAppPaymentOutcome { paid, cancelled, failed }

class InAppPaymentResult {
  const InAppPaymentResult({
    required this.outcome,
    this.status,
    this.message,
  });

  final InAppPaymentOutcome outcome;
  final PaymentStatusResult? status;
  final String? message;
}

/// Converts a standard `upi://pay?...` or `phonepe://pay?...` intent URI into a
/// targeted UPI app deep-link URI (`tez://upi/pay?...`, `phonepe://pay?...`,
/// `paytmmp://pay?...`, or generic `upi://pay?...`).
Uri? buildUpiAppIntentUri(
  String baseIntentUrl,
  String appKey, {
  Map<String, String> upiUris = const {},
}) {
  final prebuilt = upiUris[appKey.toLowerCase()];
  if (prebuilt != null && prebuilt.trim().isNotEmpty) {
    final parsed = Uri.tryParse(prebuilt.trim());
    if (parsed != null) return parsed;
  }

  final raw = baseIntentUrl.trim();
  if (raw.isEmpty) return null;
  final parsed = Uri.tryParse(raw);
  if (parsed == null) return null;

  final queryPart = parsed.hasQuery ? '?${parsed.query}' : '';
  return switch (appKey.toLowerCase()) {
    'gpay' || 'tez' => Uri.tryParse('tez://upi/pay$queryPart'),
    'phonepe' => Uri.tryParse('phonepe://pay$queryPart'),
    'paytm' => Uri.tryParse('paytmmp://pay$queryPart'),
    _ => raw.toLowerCase().startsWith('upi://')
        ? parsed
        : Uri.tryParse('upi://pay$queryPart'),
  };
}

/// Launches the native in-app UPI & Payment Gateway checkout bottom sheet.
/// Never abandons the shopper in an external browser; returns an
/// [InAppPaymentResult] whose [InAppPaymentResult.outcome] is ONLY
/// [InAppPaymentOutcome.paid] after server-side payment verification confirms
/// `captured` / `paid`.
Future<InAppPaymentResult> showInAppUpiPaymentSheet(
  BuildContext context, {
  required UserApiClient api,
  required MarketplaceStore store,
  required CheckoutResult checkoutResult,
  String? customerName,
  String? customerEmail,
  String? customerPhone,
  Duration pollInterval = const Duration(seconds: 3),
  Duration sessionTimeout = const Duration(minutes: 10),
  Future<bool> Function(Uri uri)? uriLauncher,
}) async {
  final result = await showModalBottomSheet<InAppPaymentResult>(
    context: context,
    isScrollControlled: true,
    isDismissible: false,
    enableDrag: false,
    useSafeArea: true,
    backgroundColor: Colors.transparent,
    builder: (_) => InAppUpiPaymentSheet(
      api: api,
      store: store,
      checkoutResult: checkoutResult,
      customerName: customerName,
      customerEmail: customerEmail,
      customerPhone: customerPhone,
      pollInterval: pollInterval,
      sessionTimeout: sessionTimeout,
      uriLauncher: uriLauncher,
    ),
  );
  return result ??
      const InAppPaymentResult(
        outcome: InAppPaymentOutcome.cancelled,
        message: 'Payment cancelled by customer',
      );
}

enum _PaymentSheetMode { directUpi, webView }

class InAppUpiPaymentSheet extends StatefulWidget {
  const InAppUpiPaymentSheet({
    super.key,
    required this.api,
    required this.store,
    required this.checkoutResult,
    this.customerName,
    this.customerEmail,
    this.customerPhone,
    this.pollInterval = const Duration(seconds: 3),
    this.sessionTimeout = const Duration(minutes: 10),
    this.uriLauncher,
  });

  final UserApiClient api;
  final MarketplaceStore store;
  final CheckoutResult checkoutResult;
  final String? customerName;
  final String? customerEmail;
  final String? customerPhone;
  final Duration pollInterval;
  final Duration sessionTimeout;
  final Future<bool> Function(Uri uri)? uriLauncher;

  @override
  State<InAppUpiPaymentSheet> createState() => _InAppUpiPaymentSheetState();
}

class _InAppUpiPaymentSheetState extends State<InAppUpiPaymentSheet>
    with WidgetsBindingObserver {
  late _PaymentSheetMode _mode;
  late final String _verifyIdempotencyKey = const Uuid().v4();
  Timer? _pollTimer;
  Timer? _countdownTimer;
  late int _remainingSeconds;

  bool _checkingStatus = false;
  bool _verifying = false;
  bool _completed = false;
  String? _statusNote;

  WebViewController? _webViewController;
  int _webProgress = 0;
  String? _webError;
  bool _webViewUnsupported = false;

  CheckoutPaymentInfo? get _payment => widget.checkoutResult.payment;
  String? get _trackingToken => widget.checkoutResult.effectiveTrackingToken;
  int get _amountPaise => widget.checkoutResult.effectiveAmountPaise;

  String? get _directUpiUrl {
    final fromPayment = _payment?.resolvedDirectUpiUrl;
    if (fromPayment != null) return fromPayment;
    final topUrl = widget.checkoutResult.paymentUrl?.trim();
    if (isUpiDeepLinkUrl(topUrl)) return topUrl;
    return null;
  }

  String? get _hostedWebUrl {
    final fromPayment = _payment?.paymentUrl?.trim();
    if (fromPayment != null &&
        (fromPayment.startsWith('http://') ||
            fromPayment.startsWith('https://'))) {
      return fromPayment;
    }
    final topUrl = widget.checkoutResult.paymentUrl?.trim();
    if (topUrl != null &&
        (topUrl.startsWith('http://') || topUrl.startsWith('https://'))) {
      return topUrl;
    }
    return null;
  }

  bool get _hasRazorpayInline => _payment?.hasRazorpayCheckout ?? false;
  bool get _hasRedirectForm => _payment?.hasRedirectForm ?? false;
  bool get _hasWebFlow =>
      _hostedWebUrl != null || _hasRazorpayInline || _hasRedirectForm;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _remainingSeconds = widget.sessionTimeout.inSeconds.clamp(30, 3600);
    _mode = _directUpiUrl != null
        ? _PaymentSheetMode.directUpi
        : _PaymentSheetMode.webView;

    if (_mode == _PaymentSheetMode.webView) {
      _initWebViewIfSupported();
    }

    _startCountdown();
    _startPolling();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _pollTimer?.cancel();
    _countdownTimer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !_completed) {
      // Customer just returned from GPay / PhonePe / Paytm — check immediately!
      unawaited(_checkStatus(userTriggered: false));
    }
  }

  void _startCountdown() {
    _countdownTimer?.cancel();
    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted || _completed) {
        timer.cancel();
        return;
      }
      if (_remainingSeconds <= 1) {
        timer.cancel();
        setState(() => _remainingSeconds = 0);
        unawaited(_handleSessionTimeout());
      } else {
        setState(() => _remainingSeconds -= 1);
      }
    });
  }

  Future<void> _handleSessionTimeout() async {
    await _checkStatus(userTriggered: false);
    if (!_completed && mounted) {
      _finish(
        const InAppPaymentResult(
          outcome: InAppPaymentOutcome.failed,
          message: 'Payment session timed out. Please try again.',
        ),
      );
    }
  }

  void _startPolling() {
    _pollTimer?.cancel();
    if (widget.pollInterval <= Duration.zero) return;
    _pollTimer = Timer.periodic(widget.pollInterval, (_) {
      if (!_completed && !_checkingStatus && !_verifying) {
        unawaited(_checkStatus(userTriggered: false));
      }
    });
  }

  void _finish(InAppPaymentResult result) {
    if (_completed || !mounted) return;
    _completed = true;
    _pollTimer?.cancel();
    _countdownTimer?.cancel();
    Navigator.of(context).pop(result);
  }

  Future<void> _checkStatus({required bool userTriggered}) async {
    if (_completed || _checkingStatus) return;
    if (mounted) {
      setState(() {
        _checkingStatus = true;
        if (userTriggered) {
          _statusNote = 'Checking payment confirmation...';
        }
      });
    }
    try {
      final status = await widget.api.checkOrderPaymentStatus(
        widget.checkoutResult.order.id,
        trackingToken: _trackingToken,
      );
      if (!mounted || _completed) return;
      if (status.isCapturedOrPaid) {
        HapticFeedback.mediumImpact();
        _finish(
          InAppPaymentResult(
            outcome: InAppPaymentOutcome.paid,
            status: status,
          ),
        );
        return;
      }
      if (status.isFailed) {
        _finish(
          InAppPaymentResult(
            outcome: InAppPaymentOutcome.failed,
            status: status,
            message: status.failureReason ?? 'Payment failed at gateway.',
          ),
        );
        return;
      }
      if (userTriggered) {
        setState(() {
          _statusNote =
              'Payment is still awaiting confirmation from your UPI app. Please complete approval and tap Check Status again.';
        });
      }
    } catch (_) {
      if (userTriggered && mounted) {
        setState(() {
          _statusNote = 'Could not verify status yet. Retrying automatically...';
        });
      }
    } finally {
      if (mounted && !_completed) {
        setState(() => _checkingStatus = false);
      }
    }
  }

  Future<void> _verifyCallback(Map<String, dynamic> payload) async {
    if (_completed || _verifying) return;
    if (mounted) {
      setState(() {
        _verifying = true;
        _statusNote = 'Verifying payment with store...';
      });
    }
    try {
      final status = await widget.api.verifyOrderPayment(
        widget.checkoutResult.order.id,
        payload,
        trackingToken: _trackingToken,
        idempotencyKey: _verifyIdempotencyKey,
      );
      if (!mounted || _completed) return;
      if (status.isCapturedOrPaid) {
        HapticFeedback.mediumImpact();
        _finish(
          InAppPaymentResult(
            outcome: InAppPaymentOutcome.paid,
            status: status,
          ),
        );
        return;
      }
      if (status.isFailed) {
        _finish(
          InAppPaymentResult(
            outcome: InAppPaymentOutcome.failed,
            status: status,
            message: status.failureReason ?? 'Payment verification failed.',
          ),
        );
        return;
      }
      // Still settling — let background polling continue
      setState(() {
        _statusNote = 'Confirming payment settlement...';
      });
    } catch (_) {
      if (mounted && !_completed) {
        setState(() {
          _statusNote = 'Verifying settlement status...';
        });
        unawaited(_checkStatus(userTriggered: false));
      }
    } finally {
      if (mounted && !_completed) {
        setState(() => _verifying = false);
      }
    }
  }

  Future<bool> _launchExternalUri(Uri uri) async {
    if (widget.uriLauncher != null) {
      return widget.uriLauncher!(uri);
    }
    try {
      return await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      return false;
    }
  }

  Future<void> _launchUpiApp(String appKey, String appName) async {
    final baseIntent = _directUpiUrl;
    if (baseIntent == null) return;
    HapticFeedback.selectionClick();

    final targetUri = buildUpiAppIntentUri(
      baseIntent,
      appKey,
      upiUris: _payment?.upiUris ?? const {},
    );
    var launched = false;
    if (targetUri != null) {
      launched = await _launchExternalUri(targetUri);
    }

    // Fallback to generic upi:// intent if app-specific scheme isn't installed
    if (!launched && appKey != 'other') {
      final fallbackUri = buildUpiAppIntentUri(baseIntent, 'other');
      if (fallbackUri != null) {
        launched = await _launchExternalUri(fallbackUri);
      }
    }

    if (!mounted) return;
    if (launched) {
      setState(() {
        _statusNote =
            'Approve ₹${(_amountPaise / 100).toStringAsFixed(_amountPaise % 100 == 0 ? 0 : 2)} in $appName, then return here. Checking status automatically...';
      });
    } else {
      UserToast.warning(
        '$appName is not installed on this device. Try another UPI app or web checkout.',
      );
    }
  }

  bool _isReturnCallbackUri(Uri uri) {
    final url = uri.toString().toLowerCase();
    final qp = uri.queryParameters;
    return qp.containsKey('payment_order_id') ||
        qp.containsKey('razorpay_payment_id') ||
        qp.containsKey('razorpay_payment_link_id') ||
        qp.containsKey('session_id') ||
        url.contains('/payment/callback') ||
        url.contains('/orders/track');
  }

  void _initWebViewIfSupported() {
    if (_webViewController != null) return;
    if (kIsWeb) {
      _webViewUnsupported = true;
      return;
    }
    try {
      final ctrl = WebViewController();
      ctrl
        ..setJavaScriptMode(JavaScriptMode.unrestricted)
        ..setBackgroundColor(Colors.white)
        ..addJavaScriptChannel(
          'SelfXPayment',
          onMessageReceived: (JavaScriptMessage msg) {
            try {
              final decoded = jsonDecode(msg.message);
              if (decoded is Map) {
                final data = Map<String, dynamic>.from(decoded);
                final type = data['type']?.toString().toLowerCase();
                if (type == 'paid') {
                  unawaited(_verifyCallback(data));
                } else if (type == 'dismissed' || type == 'cancelled') {
                  _finish(
                    const InAppPaymentResult(
                      outcome: InAppPaymentOutcome.cancelled,
                      message: 'Payment cancelled by customer',
                    ),
                  );
                } else if (type == 'failed') {
                  _finish(
                    InAppPaymentResult(
                      outcome: InAppPaymentOutcome.failed,
                      message: data['reason']?.toString() ?? 'Payment failed.',
                    ),
                  );
                }
              }
            } catch (_) {}
          },
        )
        ..setNavigationDelegate(
          NavigationDelegate(
            onProgress: (progress) {
              if (mounted) setState(() => _webProgress = progress);
            },
            onWebResourceError: (err) {
              if (err.isForMainFrame == true && mounted) {
                setState(() {
                  _webError = err.description.isNotEmpty
                      ? err.description
                      : 'Unable to load payment page.';
                });
              }
            },
            onNavigationRequest: (NavigationRequest req) {
              final url = req.url.trim();
              if (isUpiDeepLinkUrl(url)) {
                final uri = Uri.tryParse(url);
                if (uri != null) {
                  unawaited(_launchExternalUri(uri).then((ok) {
                    if (ok && mounted) {
                      setState(() {
                        _statusNote =
                            'Complete payment in your UPI app and return here — verifying automatically...';
                      });
                    }
                  }));
                }
                return NavigationDecision.prevent;
              }
              final uri = Uri.tryParse(url);
              if (uri != null && _isReturnCallbackUri(uri)) {
                final payload = <String, dynamic>{
                  ...uri.queryParameters,
                  'callback_url': url,
                };
                unawaited(_verifyCallback(payload));
                return NavigationDecision.prevent;
              }
              return NavigationDecision.navigate;
            },
          ),
        );

      if (_hasRazorpayInline && _hostedWebUrl == null) {
        ctrl.loadHtmlString(
          _buildRazorpayInlineHtml(
            keyId: _payment!.keyId!,
            razorpayOrderId: _payment!.razorpayOrderId!,
            amountPaise: _amountPaise,
            storeName: _payment?.payeeName ?? widget.store.name,
            orderNumber: widget.checkoutResult.order.number,
            customerName: widget.customerName,
            customerEmail: widget.customerEmail,
            customerPhone: widget.customerPhone,
          ),
          baseUrl: 'https://checkout.razorpay.com',
        );
      } else if (_hasRedirectForm && _hostedWebUrl == null) {
        ctrl.loadHtmlString(_buildAutoSubmitFormHtml(_payment!.redirectForm!));
      } else if (_hostedWebUrl != null) {
        ctrl.loadRequest(Uri.parse(_hostedWebUrl!));
      } else {
        _webViewUnsupported = true;
      }
      _webViewController = ctrl;
    } catch (_) {
      // Headless / test VM / unsupported platform: render safe fallback UI
      _webViewController = null;
      _webViewUnsupported = true;
    }
  }

  String _buildRazorpayInlineHtml({
    required String keyId,
    required String razorpayOrderId,
    required int amountPaise,
    required String storeName,
    required String orderNumber,
    String? customerName,
    String? customerEmail,
    String? customerPhone,
  }) {
    final optionsJson = jsonEncode({
      'key': keyId,
      'amount': amountPaise,
      'currency': 'INR',
      'name': storeName,
      'description': 'Order #$orderNumber',
      'order_id': razorpayOrderId,
      'prefill': {
        if (customerName != null && customerName.isNotEmpty)
          'name': customerName,
        if (customerEmail != null && customerEmail.isNotEmpty)
          'email': customerEmail,
        if (customerPhone != null && customerPhone.isNotEmpty)
          'contact': customerPhone,
      },
      'theme': {'color': '#C84B1F'},
    });

    return '''<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #FAF8F4; color: #1F1712; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; box-sizing: border-box; text-align: center; }
    .card { background: #fff; border-radius: 18px; padding: 24px; border: 1px solid #EAE3D8; max-width: 340px; width: 100%; }
    .btn { margin-top: 16px; background: #C84B1F; color: #fff; border: 0; border-radius: 12px; padding: 13px 18px; font-weight: 700; font-size: 14px; width: 100%; cursor: pointer; }
  </style>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
</head>
<body>
  <div class="card">
    <h3 style="margin:0 0 6px;">Opening Razorpay Checkout</h3>
    <p style="margin:0;color:#78675B;font-size:13px;">Secure UPI, Cards &amp; NetBanking</p>
    <button class="btn" onclick="openCheckout()">Continue to Pay</button>
  </div>
  <script>
    var baseOptions = $optionsJson;
    baseOptions.handler = function(resp) {
      if (window.SelfXPayment) {
        window.SelfXPayment.postMessage(JSON.stringify({
          type: 'paid',
          razorpay_payment_id: resp.razorpay_payment_id,
          razorpay_order_id: resp.razorpay_order_id,
          razorpay_signature: resp.razorpay_signature
        }));
      }
    };
    baseOptions.modal = {
      ondismiss: function() {
        if (window.SelfXPayment) {
          window.SelfXPayment.postMessage(JSON.stringify({ type: 'dismissed' }));
        }
      }
    };
    function openCheckout() {
      try {
        var rzp = new Razorpay(baseOptions);
        rzp.on('payment.failed', function(resp) {
          if (window.SelfXPayment) {
            window.SelfXPayment.postMessage(JSON.stringify({
              type: 'failed',
              reason: (resp && resp.error && resp.error.description) || 'Payment failed'
            }));
          }
        });
        rzp.open();
      } catch (e) {}
    }
    window.addEventListener('load', function() { setTimeout(openCheckout, 200); });
  </script>
</body>
</html>''';
  }

  String _escapeHtmlAttr(String value) => value
      .replaceAll('&', '&amp;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');

  String _buildAutoSubmitFormHtml(Map<String, dynamic> form) {
    final action = _escapeHtmlAttr(form['action']?.toString() ?? '');
    final method = _escapeHtmlAttr(
      (form['method']?.toString() ?? 'POST').toUpperCase(),
    );
    final fields = form['fields'] is Map
        ? Map<String, dynamic>.from(form['fields'] as Map)
        : const <String, dynamic>{};
    final inputs = fields.entries
        .map(
          (e) =>
              '<input type="hidden" name="${_escapeHtmlAttr(e.key)}" value="${_escapeHtmlAttr(e.value?.toString() ?? '')}" />',
        )
        .join('\n');

    return '''<!DOCTYPE html>
<html>
<head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="font-family:sans-serif;text-align:center;padding:40px;background:#FAF8F4;color:#1F1712;">
  <p>Connecting securely to payment gateway...</p>
  <form id="pgForm" method="$method" action="$action">$inputs</form>
  <script>document.getElementById('pgForm').submit();</script>
</body>
</html>''';
  }

  String _formatCountdown(int totalSeconds) {
    final m = (totalSeconds ~/ 60).toString().padLeft(2, '0');
    final s = (totalSeconds % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  void _handleCancelRequested() {
    _finish(
      const InAppPaymentResult(
        outcome: InAppPaymentOutcome.cancelled,
        message: 'Payment cancelled by customer',
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final height = MediaQuery.of(context).size.height *
        (_mode == _PaymentSheetMode.webView ? 0.92 : 0.84);
    final providerLabel = PaymentGatewayOption.fromProvider(
      widget.checkoutResult.effectiveProvider ?? 'upi',
    ).label;

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _handleCancelRequested();
      },
      child: Container(
        key: const Key('in_app_upi_payment_sheet'),
        height: height,
        decoration: BoxDecoration(
          color: taza.canvas,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          children: [
            // Header
            Container(
              color: taza.surface,
              padding: const EdgeInsets.fromLTRB(16, 10, 12, 12),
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
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Container(
                        width: 40,
                        height: 40,
                        decoration: BoxDecoration(
                          color: taza.peachSoft,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Icon(
                          Icons.verified_user_rounded,
                          color: taza.brand,
                          size: 20,
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Pay ${formatPaise(_amountPaise)}',
                              key: const Key('payment_sheet_amount_title'),
                              style: TazaType.price(
                                size: 17,
                                color: taza.ink,
                              ),
                            ),
                            Text(
                              '${_payment?.payeeName ?? widget.store.name} · #${widget.checkoutResult.order.number}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TazaType.eta(
                                size: 12,
                                color: taza.inkMuted,
                                weight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                      // Live countdown badge
                      Container(
                        key: const Key('payment_sheet_countdown_pill'),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 9,
                          vertical: 5,
                        ),
                        decoration: BoxDecoration(
                          color: _remainingSeconds <= 60
                              ? TazaColors.dealRedSoft
                              : taza.peachSoft,
                          borderRadius: BorderRadius.circular(99),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              Icons.timer_outlined,
                              size: 13,
                              color: _remainingSeconds <= 60
                                  ? taza.dealRed
                                  : taza.brand,
                            ),
                            const SizedBox(width: 4),
                            Text(
                              _formatCountdown(_remainingSeconds),
                              style: TazaType.timer(
                                size: 11.5,
                                color: _remainingSeconds <= 60
                                    ? taza.dealRed
                                    : taza.brand,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 4),
                      IconButton(
                        key: const Key('payment_sheet_close_btn'),
                        tooltip: 'Cancel payment',
                        onPressed: _handleCancelRequested,
                        icon: Icon(Icons.close_rounded, color: taza.inkMuted),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            Divider(height: 1, color: taza.border),

            // Mode switcher if BOTH Direct UPI Intent & Web Checkout are present
            if (_directUpiUrl != null && _hasWebFlow)
              Container(
                color: taza.surface,
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
                child: Row(
                  children: [
                    Expanded(
                      child: _ModeTabChip(
                        label: '1-Tap UPI Apps',
                        icon: Icons.bolt_rounded,
                        selected: _mode == _PaymentSheetMode.directUpi,
                        onTap: () => setState(
                          () => _mode = _PaymentSheetMode.directUpi,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: _ModeTabChip(
                        label: providerLabel,
                        icon: Icons.credit_card_rounded,
                        selected: _mode == _PaymentSheetMode.webView,
                        onTap: () {
                          setState(() => _mode = _PaymentSheetMode.webView);
                          _initWebViewIfSupported();
                        },
                      ),
                    ),
                  ],
                ),
              ),

            // Body
            Expanded(
              child: _mode == _PaymentSheetMode.directUpi
                  ? _buildDirectUpiBody(taza)
                  : _buildWebViewBody(taza, providerLabel),
            ),

            // Persistent Safe Footer Actions
            Container(
              color: taza.surface,
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 14),
              child: SafeArea(
                top: false,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_statusNote != null) ...[
                      Container(
                        width: double.infinity,
                        margin: const EdgeInsets.only(bottom: 10),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: taza.peachSoft,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: taza.brand.withValues(alpha: 0.25),
                          ),
                        ),
                        child: Text(
                          _statusNote!,
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: taza.isDark ? taza.brand : taza.cocoa,
                          ),
                        ),
                      ),
                    ],
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: FilledButton.icon(
                        key: const Key('payment_sheet_check_status_btn'),
                        onPressed: (_checkingStatus || _verifying)
                            ? null
                            : () => _checkStatus(userTriggered: true),
                        icon: (_checkingStatus || _verifying)
                            ? const SizedBox(
                                width: 17,
                                height: 17,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              )
                            : const Icon(Icons.check_circle_outline_rounded, size: 19),
                        label: const Text("I've completed payment — Check Status"),
                      ),
                    ),
                    const SizedBox(height: 8),
                    SizedBox(
                      width: double.infinity,
                      height: 42,
                      child: TextButton(
                        key: const Key('payment_sheet_cancel_btn'),
                        onPressed: _handleCancelRequested,
                        child: Text(
                          'Cancel & Return to Cart',
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontWeight: FontWeight.w700,
                            color: taza.inkMuted,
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

  Widget _buildDirectUpiBody(TazaColorPalette taza) {
    final merchantName = _payment?.payeeName ?? widget.store.name;
    final vpa = _payment?.vpa;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
      children: [
        // Order & Merchant Summary Card
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: taza.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: taza.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Paying to',
                          style: TextStyle(
                            fontSize: 11.5,
                            color: taza.inkMuted,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          merchantName,
                          style: TazaType.sectionTitle(
                            size: 15.5,
                            color: taza.ink,
                          ),
                        ),
                        if (vpa != null && vpa.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          Text(
                            vpa,
                            style: TazaType.eta(
                              size: 11.5,
                              color: taza.inkMuted,
                              weight: FontWeight.w500,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text(
                        formatPaise(_amountPaise),
                        style: TazaType.price(size: 20, color: taza.brand),
                      ),
                      const SizedBox(height: 2),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            Icons.autorenew_rounded,
                            size: 12,
                            color: taza.mintText,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            'Auto-verifying',
                            style: TazaType.badge(
                              size: 10,
                              color: taza.mintText,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        Text(
          'Choose a UPI app for 1-tap payment',
          style: TazaType.sectionTitle(size: 15, color: taza.ink),
        ),
        const SizedBox(height: 4),
        Text(
          'Your order confirms automatically as soon as you approve payment.',
          style: TextStyle(
            fontSize: 12.5,
            color: taza.inkMuted,
          ),
        ),
        const SizedBox(height: 14),
        // 1-Tap UPI App Grid
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 10,
          crossAxisSpacing: 10,
          childAspectRatio: 2.35,
          children: [
            _UpiAppTile(
              key: const Key('upi_app_btn_gpay'),
              label: 'Google Pay',
              subtitle: 'GPay UPI',
              badgeColor: const Color(0xFF1A73E8),
              icon: Icons.account_balance_wallet_rounded,
              onTap: () => _launchUpiApp('gpay', 'Google Pay'),
            ),
            _UpiAppTile(
              key: const Key('upi_app_btn_phonepe'),
              label: 'PhonePe',
              subtitle: 'Instant UPI',
              badgeColor: const Color(0xFF5F259F),
              icon: Icons.phone_android_rounded,
              onTap: () => _launchUpiApp('phonepe', 'PhonePe'),
            ),
            _UpiAppTile(
              key: const Key('upi_app_btn_paytm'),
              label: 'Paytm',
              subtitle: 'UPI & Balance',
              badgeColor: const Color(0xFF00BAF2),
              icon: Icons.payments_rounded,
              onTap: () => _launchUpiApp('paytm', 'Paytm'),
            ),
            _UpiAppTile(
              key: const Key('upi_app_btn_other'),
              label: 'Other UPI App',
              subtitle: 'BHIM, CRED, Bank',
              badgeColor: taza.brand,
              icon: Icons.qr_code_2_rounded,
              onTap: () => _launchUpiApp('other', 'UPI App'),
            ),
          ],
        ),
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: taza.surface,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: taza.border),
          ),
          child: Row(
            children: [
              Icon(Icons.lock_outline_rounded, size: 16, color: taza.mintText),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '100% encrypted payment. If cancelled or unpaid, your cart stays untouched and reserved stock is released immediately.',
                  style: TextStyle(
                    fontSize: 11.5,
                    color: taza.inkMuted,
                    height: 1.35,
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildWebViewBody(TazaColorPalette taza, String providerLabel) {
    if (_webViewUnsupported || _webViewController == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 60,
                height: 60,
                decoration: BoxDecoration(
                  color: taza.peachSoft,
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  Icons.payment_rounded,
                  size: 28,
                  color: taza.brand,
                ),
              ),
              const SizedBox(height: 14),
              Text(
                'Complete $providerLabel Payment',
                textAlign: TextAlign.center,
                style: TazaType.sectionTitle(size: 16.5, color: taza.ink),
              ),
              const SizedBox(height: 6),
              Text(
                'We are checking payment status automatically every few seconds.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13, color: taza.inkMuted),
              ),
              if (_hostedWebUrl != null) ...[
                const SizedBox(height: 16),
                OutlinedButton.icon(
                  key: const Key('payment_sheet_open_hosted_btn'),
                  onPressed: () {
                    final uri = Uri.tryParse(_hostedWebUrl!);
                    if (uri != null) {
                      unawaited(_launchExternalUri(uri));
                    }
                  },
                  icon: const Icon(Icons.open_in_new_rounded, size: 17),
                  label: const Text('Open Secure Payment Page'),
                ),
              ],
            ],
          ),
        ),
      );
    }

    return Stack(
      children: [
        WebViewWidget(
          key: const Key('payment_sheet_webview'),
          controller: _webViewController!,
        ),
        if (_webProgress < 100)
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: LinearProgressIndicator(
              value: _webProgress > 0 ? _webProgress / 100.0 : null,
              minHeight: 3,
              color: taza.brand,
              backgroundColor: taza.peachSoft,
            ),
          ),
        if (_webError != null)
          Positioned.fill(
            child: Container(
              color: taza.canvas,
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    Icons.wifi_off_rounded,
                    size: 40,
                    color: taza.inkMuted,
                  ),
                  const SizedBox(height: 12),
                  Text(
                    'Payment page could not load',
                    style: TazaType.sectionTitle(size: 16, color: taza.ink),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    _webError!,
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: taza.inkMuted),
                  ),
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: () {
                      setState(() => _webError = null);
                      _webViewController?.reload();
                    },
                    child: const Text('Reload Checkout'),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

class _ModeTabChip extends StatelessWidget {
  const _ModeTabChip({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: selected ? taza.peachSoft : taza.canvas,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(
            color: selected ? taza.brand : taza.border,
            width: selected ? 1.4 : 1,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              icon,
              size: 15,
              color: selected ? taza.brand : taza.inkMuted,
            ),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 12,
                  fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                  color: selected ? taza.ink : taza.inkMuted,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _UpiAppTile extends StatelessWidget {
  const _UpiAppTile({
    super.key,
    required this.label,
    required this.subtitle,
    required this.badgeColor,
    required this.icon,
    required this.onTap,
  });

  final String label;
  final String subtitle;
  final Color badgeColor;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Material(
      color: taza.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: taza.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: badgeColor.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(10),
                ),
                alignment: Alignment.center,
                child: Icon(icon, size: 19, color: badgeColor),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 13,
                        fontWeight: FontWeight.w800,
                        color: taza.ink,
                      ),
                    ),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontFamily: AppTheme.fontFamily,
                        fontSize: 11,
                        fontWeight: FontWeight.w500,
                        color: taza.inkMuted,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
