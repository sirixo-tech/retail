import 'dart:async';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/error_humanizer.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../../widgets/taza_error_view.dart';
import '../../widgets/taza_glass.dart';
import '../../widgets/taza_google_map.dart';
import '../profile/profile_screen.dart';

/// Screen 11 (Reference Image 11): Taza Live Order Tracking.
/// - Top: Runtime Super Admin `TazaGoogleMap` (strictly honoring `track.showLiveMap`)
///   with floating white circular `←` & `? Help` buttons + burnt-orange `🛵 Arriving in X mins` pill
/// - Warm cream bottom section with crisp white cards:
///   1. `On the way · X mins` + blush pulsing `Live` badge + 4-segment progress bar
///      (`Placed` emerald, `Packed` emerald, `On way` burnt-orange, `Arrived` stone)
///   2. Delivery Partner card (monogram ring, name, vehicle, peach Chat button, burnt-orange Call button)
///   3. Delivery address & 6-digit `PIN ******` badge
///   4. Itemized order summary card + Invoice PDF download
class LiveTrackingScreen extends StatefulWidget {
  const LiveTrackingScreen({
    super.key,
    required this.orderNumber,
    this.trackingToken,
    this.initialSummary,
    this.initialTrack,
    this.enableAutoPoll = true,
    this.phoneLauncher,
  });

  final String orderNumber;
  final String? trackingToken;
  final OrderSummary? initialSummary;
  final LiveOrderTrack? initialTrack;
  final bool enableAutoPoll;
  final Future<bool> Function(Uri uri)? phoneLauncher;

  @override
  State<LiveTrackingScreen> createState() => _LiveTrackingScreenState();
}

class _LiveTrackingScreenState extends State<LiveTrackingScreen>
    with SingleTickerProviderStateMixin {
  LiveOrderTrack? _track;
  bool _loading = true;
  bool _fetching = false;
  String? _error;
  Timer? _pollTimer;
  late final AnimationController _pulseCtrl;

  static const _stageLabels = [
    'Placed',
    'Confirmed',
    'Packing',
    'On the way',
    'Delivered',
  ];

  @override
  void initState() {
    super.initState();
    _pulseCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    );

    if (widget.initialTrack != null) {
      _track = widget.initialTrack;
      _loading = false;
    }

    _syncLivePollingAndPulse();

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (widget.initialTrack == null) {
        _fetchTrack();
      }
      _syncLivePollingAndPulse();
    });
  }

  void _syncLivePollingAndPulse() {
    final terminal = _track?.isTerminal ?? false;
    if (terminal) {
      _pollTimer?.cancel();
      _pollTimer = null;
      if (_pulseCtrl.isAnimating) {
        _pulseCtrl.stop();
      }
      return;
    }

    if (!tazaIsTestBinding() && !_pulseCtrl.isAnimating) {
      _pulseCtrl.repeat(reverse: true);
    }

    if (widget.enableAutoPoll && _pollTimer == null) {
      _pollTimer = Timer.periodic(
        const Duration(seconds: 15),
        (_) => _fetchTrack(silent: true),
      );
    }
  }

  @override
  void didUpdateWidget(covariant LiveTrackingScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialTrack != oldWidget.initialTrack &&
        widget.initialTrack != null) {
      _track = widget.initialTrack;
      _loading = false;
      _syncLivePollingAndPulse();
    } else if (widget.orderNumber != oldWidget.orderNumber) {
      _fetchTrack();
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _pulseCtrl.dispose();
    super.dispose();
  }

  Future<void> _fetchTrack({bool silent = false}) async {
    if (_fetching) return;
    if (silent && (_track?.isTerminal ?? false)) {
      _syncLivePollingAndPulse();
      return;
    }
    _fetching = true;
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final state = AppStateScope.of(context);
      final data = await state.api.trackOrder(
        orderNumber: widget.orderNumber,
        token: widget.trackingToken,
        phone: state.shopper?.phone,
      );
      if (!mounted) return;
      setState(() {
        _track = data;
        _loading = false;
        _error = null;
      });
      _syncLivePollingAndPulse();
    } catch (e) {
      if (!mounted) return;
      if (_track == null && widget.initialSummary != null) {
        final s = widget.initialSummary!;
        setState(() {
          _track = LiveOrderTrack(
            orderId: s.id,
            orderNumber: s.number,
            tokenDisplay: s.tokenDisplay,
            status: s.status,
            deliveryStatus: s.deliveryStatus,
            totalPaise: s.totalPaise,
            subtotalPaise: s.subtotalPaise,
            deliveryFeePaise: s.deliveryFeePaise,
            discountPaise: s.discountPaise,
            itemCount: s.itemCount,
            paymentMethod: s.paymentMethod,
            paymentStatus: s.paymentStatus,
            estimatedDeliveryLabel: s.estimatedDeliveryLabel,
            deliveryOtp: s.deliveryOtp,
            driverName: s.driverName,
            customerAddress: s.deliveryAddress,
            storeName: s.storeName,
            storeSlug: s.storeSlug,
            invoiceUrl: s.invoiceUrl,
            lines: s.lines,
          );
          _loading = false;
        });
        _syncLivePollingAndPulse();
      } else {
        setState(() {
          _error = UserErrorHumanizer.humanize(e);
          _loading = false;
        });
      }
    } finally {
      _fetching = false;
    }
  }

  Future<void> _dialPhone(String? phone) async {
    final cleaned = phone?.trim() ?? '';
    if (cleaned.isEmpty || cleaned.contains('*')) {
      UserToast.info('Partner phone number will appear once assigned.');
      return;
    }
    final uri = Uri(scheme: 'tel', path: cleaned);
    if (widget.phoneLauncher != null) {
      await widget.phoneLauncher!(uri);
      return;
    }
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri);
    } else {
      UserToast.info('Call partner at $cleaned');
    }
  }

  Future<void> _callDeliveryPartner(LiveOrderTrack track) async {
    final state = AppStateScope.of(context);
    final orderId = track.orderId?.trim() ?? widget.initialSummary?.id.trim() ?? '';

    if (track.shouldUseMaskedCalling) {
      if (!track.canCallDriver) {
        UserToast.info('Calling is available once a delivery partner is on the way.');
        return;
      }
      if (orderId.isEmpty) {
        UserToast.info('Connecting line is not ready yet. Please use in-app chat.');
        return;
      }
      try {
        final result = await state.api.initiateMaskedDriverCall(
          orderId,
          trackingToken: widget.trackingToken ?? widget.initialSummary?.trackingToken,
          storeSlug: track.storeSlug,
          orderNumber: track.orderNumber,
          phone: state.shopper?.phone,
        );
        if (!mounted) return;
        if (result.isMaskedBridge) {
          await _showMaskedCallConnectingSheet(result);
          return;
        }
        if (result.isVirtualNumber &&
            result.virtualNumber != null &&
            result.virtualNumber!.trim().isNotEmpty) {
          await _dialPhone(result.virtualNumber);
          return;
        }
        final fallback = (result.fallbackPhone != null &&
                result.fallbackPhone!.trim().isNotEmpty)
            ? result.fallbackPhone!.trim()
            : (track.driverPhone ?? track.storePhone);
        if (fallback != null &&
            fallback.trim().isNotEmpty &&
            !fallback.contains('*')) {
          await _dialPhone(fallback);
          return;
        }
        UserToast.info(
          result.message.isNotEmpty
              ? result.message
              : 'Number protected via Company Delivery Line. Use in-app chat to reach your partner.',
        );
      } catch (e) {
        if (!mounted) return;
        UserToast.error(e.toString());
      }
      return;
    }

    // Masked calling disabled: fall back cleanly to driverPhone (if allowed) or storePhone
    final directTarget =
        (track.canCallDriver ? track.driverPhone : null) ?? track.storePhone;
    await _dialPhone(directTarget);
  }

  Future<void> _showMaskedCallConnectingSheet(MaskedCallResult result) async {
    final taza = context.taza;
    final brand = (result.brandCallerId != null &&
            result.brandCallerId!.trim().isNotEmpty)
        ? result.brandCallerId!.trim()
        : 'Company Delivery Line';

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => Container(
        key: const Key('masked_call_connecting_sheet'),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 24),
        decoration: BoxDecoration(
          color: taza.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
          border: Border(top: BorderSide(color: taza.border)),
        ),
        child: SafeArea(
          top: false,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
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
                Center(
                  child: Container(
                    width: 52,
                    height: 52,
                    decoration: BoxDecoration(
                      color: taza.mintBg,
                      shape: BoxShape.circle,
                      border: Border.all(color: taza.mintBorder),
                    ),
                    child: Icon(
                      Icons.phone_in_talk_rounded,
                      size: 26,
                      color: taza.mintText,
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  'Connecting via Company Delivery Line…',
                  textAlign: TextAlign.center,
                  style: TazaType.sectionTitle(size: 17, color: taza.ink),
                ),
                const SizedBox(height: 8),
                Text(
                  'Answer the incoming call from $brand to connect with your delivery partner.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 13.5,
                    color: taza.inkMuted,
                    height: 1.4,
                  ),
                ),
                if (result.message.trim().isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 8,
                    ),
                    decoration: BoxDecoration(
                      color: taza.canvas,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: taza.border),
                    ),
                    child: Text(
                      result.message.trim(),
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12, color: taza.inkMuted),
                    ),
                  ),
                ],
                const SizedBox(height: 12),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      Icons.verified_user_outlined,
                      size: 15,
                      color: taza.mintText,
                    ),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(
                        'Your personal mobile number stays private',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: taza.mintText,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                FilledButton(
                  key: const Key('masked_call_sheet_done_btn'),
                  onPressed: () => Navigator.of(ctx).pop(),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                  ),
                  child: const Text('Got It'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _openInvoice(LiveOrderTrack track) async {
    // Strictly use server-signed invoice URL (F-17); never construct an unsigned URL.
    final rawUrl = track.invoiceUrl?.trim().isNotEmpty == true
        ? track.invoiceUrl!.trim()
        : widget.initialSummary?.invoiceUrl?.trim();
    if (rawUrl == null || rawUrl.isEmpty) {
      UserToast.info('Invoice PDF will be available once billed.');
      return;
    }
    final uri = Uri.tryParse(rawUrl);
    if (uri != null && await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } else {
      UserToast.info('Invoice link ready: $rawUrl');
    }
  }

  Future<void> _openChatDrawer() async {
    final state = AppStateScope.of(context);
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _OrderChatSheet(
        state: state,
        orderNumber: widget.orderNumber,
        trackingToken: widget.trackingToken,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final state = AppStateScope.maybeOf(context);
    final track = _track;

    if (_loading && track == null) {
      return Scaffold(
        key: const Key('live_tracking_loading_skeleton'),
        backgroundColor: taza.canvas,
        body: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: const [
                TazaShimmerBox(height: 220, borderRadius: 18),
                SizedBox(height: 14),
                TazaShimmerBox(height: 118, borderRadius: 16),
                SizedBox(height: 12),
                TazaShimmerBox(height: 86, borderRadius: 16),
                SizedBox(height: 12),
                TazaShimmerBox(height: 132, borderRadius: 16),
              ],
            ),
          ),
        ),
      );
    }

    if (track == null) {
      return Scaffold(
        backgroundColor: taza.canvas,
        appBar: AppBar(title: const Text('Live Tracking')),
        body: TazaErrorView.fromError(
          _error ?? 'Could not load tracking details.',
          key: const Key('live_tracking_error_view'),
          title: 'Tracking unavailable',
          retryLabel: 'Retry Tracking',
          onRetry: _fetchTrack,
          secondaryLabel: Navigator.of(context).canPop() ? 'Go Back' : null,
          onSecondary: Navigator.of(context).canPop()
              ? () => Navigator.of(context).pop()
              : null,
        ),
      );
    }

    final etaText = formatEtaOrNull(
      track.etaMinutes,
      fallbackLabel: track.estimatedDeliveryLabel,
    );
    final arrivalPillText = formatArrivalLabel(
      etaText,
      fallback: track.displayStatus,
    );
    final driverInitial =
        (track.driverName != null && track.driverName!.trim().isNotEmpty)
            ? track.driverName!.trim()[0].toUpperCase()
            : 'R';
    final addressText = track.customerAddress ??
        state?.activeAddress?.formattedLine ??
        'Your delivery address';
    final itemPreview = track.lines.isNotEmpty
        ? track.lines.map((l) => l.name).take(3).join(', ')
        : track.storeName;

    return Scaffold(
      backgroundColor: taza.canvas,
      body: Column(
        children: [
          // Top Map OR Clean Status-Only Header strictly respecting `track.showLiveMap`!
          SizedBox(
            height: track.showLiveMap ? 280 : 210,
            width: double.infinity,
            child: Stack(
              fit: StackFit.expand,
              children: [
                if (track.showLiveMap)
                  TazaGoogleMap(
                    stageIndex: track.stageIndex,
                    storeLat: track.storeLat,
                    storeLng: track.storeLng,
                    customerLat: track.customerLat,
                    customerLng: track.customerLng,
                    driverLat: track.driverLat,
                    driverLng: track.driverLng,
                    storeName: track.storeName,
                  )
                else
                  _TazaStatusOnlyHeader(
                    key: const Key('live_tracking_status_only_header'),
                    track: track,
                    etaText: etaText,
                    pulse: _pulseCtrl,
                  ),

                // Floating White Circular ← and ? Help Buttons (Image 11)
                Positioned(
                  top: 0,
                  left: 0,
                  right: 0,
                  child: SafeArea(
                    bottom: false,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 10,
                      ),
                      child: Row(
                        children: [
                          _FloatingWhiteCircle(
                            icon: Icons.arrow_back_rounded,
                            onTap: () => Navigator.of(context).pop(),
                          ),
                          const Spacer(),
                          TazaGlassSurface(
                            borderRadius: BorderRadius.circular(99),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.12),
                                blurRadius: 10,
                                offset: const Offset(0, 3),
                              ),
                            ],
                            child: Material(
                              color: Colors.transparent,
                              child: InkWell(
                                onTap: () => _openChatDrawer(),
                                borderRadius: BorderRadius.circular(99),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 9,
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(
                                        Icons.help_outline_rounded,
                                        size: 17,
                                        color: taza.ink,
                                      ),
                                      const SizedBox(width: 6),
                                      Text(
                                        'Help',
                                        style: TextStyle(
                                          fontFamily: AppTheme.fontFamily,
                                          fontSize: 13,
                                          fontWeight: FontWeight.w700,
                                          color: taza.ink,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),

                // Floating Burnt-Orange Arrival Pill
                if (track.showLiveMap)
                  Positioned(
                    bottom: 14,
                    left: 16,
                    right: 16,
                    child: Center(
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 16,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: taza.brand,
                          borderRadius: BorderRadius.circular(99),
                          boxShadow: [
                            BoxShadow(
                              color: taza.brand.withValues(alpha: 0.35),
                              blurRadius: 12,
                              offset: const Offset(0, 4),
                            ),
                          ],
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.two_wheeler_rounded,
                              color: Colors.white,
                              size: 16,
                            ),
                            const SizedBox(width: 6),
                            Flexible(
                              child: Text(
                                arrivalPillText,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TazaType.eta(
                                  size: 13,
                                  color: Colors.white,
                                  weight: FontWeight.w800,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),

          // Warm Cream Bottom Cards (Image 11)
          Expanded(
            child: RefreshIndicator(
              color: taza.brand,
              onRefresh: () => _fetchTrack(),
              child: ListView(
                key: const Key('live_tracking_obsidian_sheet'),
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
                children: [
                  // Card 1: Status + Pulsing Live Badge + 4-Segment Progress Bar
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
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    etaText != null
                                        ? '${track.displayStatus} · $etaText'
                                        : track.displayStatus,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TazaType.price(
                                      size: 19,
                                      color: taza.ink,
                                    ),
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    'Order #${track.orderNumber} · ${track.storeName}',
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      color: taza.inkMuted,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            if (track.isCancelledOrFailed)
                              Container(
                                key: const Key('live_tracking_terminal_badge'),
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 5,
                                ),
                                decoration: BoxDecoration(
                                  color: taza.dealRed.withValues(alpha: 0.12),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Text(
                                  track.displayStatus,
                                  style: TazaType.badge(
                                    size: 11.5,
                                    color: taza.dealRed,
                                  ),
                                ),
                              )
                            else if (track.isDelivered)
                              const TazaMintBadge(
                                key: Key('live_tracking_terminal_badge'),
                                label: 'Delivered',
                                fontSize: 11.5,
                              )
                            else
                              FadeTransition(
                                opacity: Tween(begin: 0.55, end: 1.0)
                                    .animate(_pulseCtrl),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 10,
                                    vertical: 5,
                                  ),
                                  decoration: BoxDecoration(
                                    color: taza.peachSoft,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: Text(
                                    'Live',
                                    style: TazaType.badge(
                                      size: 11.5,
                                      color:
                                          taza.isDark ? taza.brand : taza.cocoa,
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                        const SizedBox(height: 16),
                        if (track.isCancelledOrFailed)
                          Container(
                            key: const Key('live_tracking_cancelled_notice'),
                            width: double.infinity,
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: taza.dealRed.withValues(alpha: 0.08),
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(
                                color: taza.dealRed.withValues(alpha: 0.30),
                              ),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Icon(
                                      Icons.error_outline_rounded,
                                      color: taza.dealRed,
                                      size: 20,
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        track.status.toLowerCase() ==
                                                    'delivery_failed' ||
                                                track.deliveryStatus
                                                        ?.toLowerCase() ==
                                                    'failed'
                                            ? 'Delivery could not be completed. Please contact store support for redelivery or a refund.'
                                            : track.status.toLowerCase() ==
                                                    'expired'
                                                ? 'This order expired before payment was completed. You can place a fresh order anytime.'
                                                : 'This order was ${track.displayStatus.toLowerCase()}. Need assistance? Reach out to store support.',
                                        style: TextStyle(
                                          fontSize: 12.5,
                                          height: 1.4,
                                          color: taza.ink,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 12),
                                SizedBox(
                                  width: double.infinity,
                                  child: OutlinedButton.icon(
                                    key: const Key(
                                      'live_tracking_failed_support_btn',
                                    ),
                                    onPressed: () => showStoreSupportSheet(
                                      context,
                                      storeSlug: track.storeSlug,
                                      initialOrderNumber: track.orderNumber,
                                      initialSubject:
                                          '${track.displayStatus} — Order #${track.orderNumber}',
                                    ),
                                    style: OutlinedButton.styleFrom(
                                      foregroundColor: taza.dealRed,
                                      side: BorderSide(
                                        color: taza.dealRed.withValues(alpha: 0.5),
                                      ),
                                      minimumSize: const Size.fromHeight(40),
                                    ),
                                    icon: const Icon(
                                      Icons.support_agent_rounded,
                                      size: 17,
                                    ),
                                    label: const Text('Contact Store Support'),
                                  ),
                                ),
                              ],
                            ),
                          )
                        else
                          // Unified 5-Segment Progress Bar (`Placed → Confirmed → Packing → On the way → Delivered`)
                          Row(
                            key: const Key('live_tracking_progress_bar'),
                            children: List.generate(5, (i) {
                              final completed =
                                  i < track.stageIndex || track.isDelivered;
                              final current =
                                  !track.isDelivered && i == track.stageIndex;
                              final barColor = completed
                                  ? taza.mintBorder
                                  : (current ? taza.brand : taza.border);
                              return Expanded(
                                child: Padding(
                                  padding: EdgeInsets.only(right: i == 4 ? 0 : 5),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      AnimatedContainer(
                                        duration:
                                            const Duration(milliseconds: 300),
                                        height: 5,
                                        decoration: BoxDecoration(
                                          color: barColor,
                                          borderRadius:
                                              BorderRadius.circular(99),
                                        ),
                                      ),
                                      const SizedBox(height: 6),
                                      Text(
                                        _stageLabels[i],
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontFamily: AppTheme.fontFamily,
                                          fontSize: 10.5,
                                          fontWeight: current || completed
                                              ? FontWeight.w700
                                              : FontWeight.w500,
                                          color: current
                                              ? (taza.isDark
                                                  ? taza.brand
                                                  : taza.cocoa)
                                              : (completed
                                                  ? taza.ink
                                                  : taza.inkMuted),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              );
                            }),
                          ),
                      ],
                    ),
                  ),

                  const SizedBox(height: 12),

                  // Card 2: Delivery Partner Card (Monogram Ring + Chat + Call)
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: taza.surface,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: taza.border),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 48,
                          height: 48,
                          decoration: BoxDecoration(
                            color: taza.peachSoft,
                            shape: BoxShape.circle,
                            border: Border.all(color: taza.brand, width: 1.6),
                          ),
                          alignment: Alignment.center,
                          child: Text(
                            driverInitial,
                            style: TazaType.sectionTitle(
                              size: 18,
                              color: taza.isDark ? taza.brand : taza.cocoa,
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                track.driverName ?? 'Assigning Delivery Partner',
                                style: TazaType.sectionTitle(
                                    size: 15, color: taza.ink),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                track.shouldUseMaskedCalling
                                    ? (track.driverVehicleNumber != null
                                        ? '${track.driverVehicleType ?? 'Scooter'} · ${track.driverVehicleNumber} · Company Delivery Line'
                                        : 'Company Delivery Line')
                                    : (track.driverVehicleNumber != null
                                        ? '${track.driverVehicleType ?? 'Scooter'} · ${track.driverVehicleNumber}'
                                        : 'Verified SelfX delivery partner'),
                                key: const Key('live_tracking_driver_subtitle'),
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        InkWell(
                          key: const Key('live_tracking_chat_btn'),
                          onTap: _openChatDrawer,
                          borderRadius: BorderRadius.circular(99),
                          child: Container(
                            width: 42,
                            height: 42,
                            decoration: BoxDecoration(
                              color: taza.peachSoft,
                              shape: BoxShape.circle,
                            ),
                            child: Icon(
                              Icons.chat_bubble_outline_rounded,
                              color: taza.isDark ? taza.brand : taza.cocoa,
                              size: 20,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        InkWell(
                          key: const Key('live_tracking_call_btn'),
                          onTap: () => _callDeliveryPartner(track),
                          borderRadius: BorderRadius.circular(99),
                          child: Container(
                            width: 42,
                            height: 42,
                            decoration: BoxDecoration(
                              color: taza.brand,
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(
                              Icons.call_outlined,
                              color: Colors.white,
                              size: 20,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),

                  const SizedBox(height: 12),

                  // Card 3: Delivery Address + 6-Digit PIN Badge (Image 11)
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: taza.surface,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: taza.border),
                    ),
                    child: Row(
                      children: [
                        Icon(Icons.door_front_door_outlined,
                            color: taza.cocoa, size: 22),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Doorstep Delivery',
                                style: TextStyle(
                                  fontWeight: FontWeight.w800,
                                  fontSize: 14,
                                  color: taza.ink,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                addressText,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        if (track.deliveryOtp != null &&
                            track.deliveryOtp!.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 6,
                            ),
                            decoration: BoxDecoration(
                              color: taza.highlightTile,
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(color: taza.border),
                            ),
                            child: Text(
                              'PIN ${track.deliveryOtp!}',
                              style: TazaType.pin(size: 12.5, color: taza.ink),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),

                  const SizedBox(height: 12),

                  // Card 4: Itemized Order Summary + Invoice PDF (Image 11)
                  InkWell(
                    key: const Key('live_tracking_invoice_card'),
                    onTap: () => _openInvoice(track),
                    borderRadius: BorderRadius.circular(16),
                    child: Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: taza.surface,
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: taza.border),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            Icons.receipt_long_outlined,
                            color: taza.inkMuted,
                            size: 22,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${track.itemCount} ${track.itemCount == 1 ? 'item' : 'items'} · ${formatPaise(track.totalPaise)} ${track.isPaid ? 'Paid' : track.paymentMethod.toUpperCase()}',
                                  style: TazaType.price(
                                    size: 14.5,
                                    color: taza.ink,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  itemPreview,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    color: taza.inkMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Icon(Icons.chevron_right_rounded,
                              color: taza.inkMuted),
                        ],
                      ),
                    ),
                  ),

                  // Pre-packing Store Support cancellation guidance (`placed` or auto-confirmed `accepted`, F-45 — no self-cancel)
                  if (track.canContactCancelSupport) ...[
                    const SizedBox(height: 12),
                    Material(
                      color: taza.surface,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                        side: BorderSide(color: taza.border),
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        key: const Key('live_tracking_cancel_support_btn'),
                        onTap: () => showStoreSupportSheet(
                          context,
                          storeSlug: track.storeSlug,
                          initialOrderNumber: track.orderNumber,
                          initialSubject:
                              'Cancel request · Order #${track.orderNumber}',
                        ),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 12,
                          ),
                          child: Row(
                            children: [
                              Icon(
                                Icons.support_agent_rounded,
                                size: 18,
                                color: taza.inkMuted,
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Text(
                                  'Need to cancel? Contact Store Support',
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                    color: taza.isDark ? taza.brand : taza.cocoa,
                                  ),
                                ),
                              ),
                              Icon(
                                Icons.chevron_right_rounded,
                                size: 18,
                                color: taza.inkMuted,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FloatingWhiteCircle extends StatelessWidget {
  const _FloatingWhiteCircle({
    required this.icon,
    required this.onTap,
  });

  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return TazaGlassSurface(
      borderRadius: BorderRadius.circular(99),
      boxShadow: [
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.14),
          blurRadius: 10,
          offset: const Offset(0, 3),
        ),
      ],
      child: Material(
        color: Colors.transparent,
        shape: const CircleBorder(),
        child: InkWell(
          onTap: onTap,
          customBorder: const CircleBorder(),
          child: SizedBox(
            width: 40,
            height: 40,
            child: Icon(icon, color: taza.ink, size: 20),
          ),
        ),
      ),
    );
  }
}

class _TazaStatusOnlyHeader extends StatelessWidget {
  const _TazaStatusOnlyHeader({
    super.key,
    required this.track,
    required this.etaText,
    required this.pulse,
  });

  final LiveOrderTrack track;
  final String? etaText;
  final Animation<double> pulse;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final isFailed = track.isCancelledOrFailed;
    final headerTint = isFailed
        ? taza.dealRed.withValues(alpha: taza.isDark ? 0.16 : 0.08)
        : taza.highlightTile;
    final accent = isFailed ? taza.dealRed : taza.brand;
    return Container(
      decoration: BoxDecoration(
        color: headerTint,
        border: Border(bottom: BorderSide(color: taza.border)),
      ),
      child: Center(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 56, 24, 16),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              ScaleTransition(
                scale: isFailed
                    ? const AlwaysStoppedAnimation<double>(1.0)
                    : Tween(begin: 0.95, end: 1.05).animate(pulse),
                child: Container(
                  width: 64,
                  height: 64,
                  decoration: BoxDecoration(
                    color: taza.surface,
                    shape: BoxShape.circle,
                    border: Border.all(color: accent, width: 1.8),
                  ),
                  child: Icon(
                    isFailed
                        ? Icons.error_outline_rounded
                        : Icons.two_wheeler_rounded,
                    color: accent,
                    size: 30,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                track.displayStatus,
                style: TazaType.sectionTitle(
                  size: 20,
                  color: isFailed ? taza.dealRed : taza.ink,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                isFailed
                    ? 'Order #${track.orderNumber}'
                    : (etaText != null
                        ? 'Live status updates · $etaText'
                        : 'Live status updates'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TazaType.eta(
                  size: 12.5,
                  color: taza.inkMuted,
                  weight: FontWeight.w500,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Live Order Chat Bottom Sheet with 5-second message polling (F-43) and
/// clean controller/timer disposal (F-53).
class _OrderChatSheet extends StatefulWidget {
  const _OrderChatSheet({
    required this.state,
    required this.orderNumber,
    this.trackingToken,
  });

  final AppState state;
  final String orderNumber;
  final String? trackingToken;

  @override
  State<_OrderChatSheet> createState() => _OrderChatSheetState();
}

class _OrderChatSheetState extends State<_OrderChatSheet> {
  final TextEditingController _msgCtrl = TextEditingController();
  List<OrderChatMessage> _messages = const [];
  bool _loading = true;
  bool _sending = false;
  bool _polling = false;
  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    _loadMessages(initial: true);
    _pollTimer = Timer.periodic(
      const Duration(seconds: 5),
      (_) => _loadMessages(),
    );
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _msgCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadMessages({bool initial = false}) async {
    if (_polling) return;
    _polling = true;
    try {
      final fetched = await widget.state.api.fetchOrderMessages(
        orderNumber: widget.orderNumber,
        token: widget.trackingToken,
      );
      if (!mounted) return;
      setState(() {
        _messages = fetched;
        if (initial) _loading = false;
      });
    } catch (_) {
      if (mounted && initial) setState(() => _loading = false);
    } finally {
      _polling = false;
    }
  }

  Future<void> _send() async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      final sent = await widget.state.api.sendOrderMessage(
        orderNumber: widget.orderNumber,
        message: text,
        token: widget.trackingToken,
      );
      _msgCtrl.clear();
      if (!mounted) return;
      setState(() {
        _messages = [..._messages, sent];
        _sending = false;
      });
    } catch (e) {
      UserToast.error(e.toString());
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      key: const Key('order_live_chat_sheet'),
      height: MediaQuery.of(context).size.height * 0.68,
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom,
      ),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 14, 14, 10),
            child: Row(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    color: taza.peachSoft,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    Icons.chat_bubble_outline_rounded,
                    color: taza.brand,
                    size: 18,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Order Live Chat',
                        style: TazaType.sectionTitle(size: 16, color: taza.ink),
                      ),
                      Text(
                        'Order #${widget.orderNumber}',
                        style: TextStyle(fontSize: 12, color: taza.inkMuted),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.of(context).pop(),
                  icon: Icon(Icons.close_rounded, color: taza.inkMuted),
                ),
              ],
            ),
          ),
          Divider(height: 1, color: taza.border),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _messages.isEmpty
                    ? Center(
                        child: Text(
                          'Send a quick note to the delivery partner or store.',
                          style: TextStyle(color: taza.inkMuted),
                        ),
                      )
                    : ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: _messages.length,
                        itemBuilder: (_, i) {
                          final m = _messages[i];
                          return Align(
                            alignment: m.isFromCustomer
                                ? Alignment.centerRight
                                : Alignment.centerLeft,
                            child: Container(
                              margin: const EdgeInsets.only(bottom: 10),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 14,
                                vertical: 10,
                              ),
                              constraints: const BoxConstraints(maxWidth: 280),
                              decoration: BoxDecoration(
                                color: m.isFromCustomer
                                    ? taza.brand
                                    : taza.highlightTile,
                                borderRadius: BorderRadius.circular(14),
                                border: m.isFromCustomer
                                    ? null
                                    : Border.all(color: taza.border),
                              ),
                              child: Text(
                                m.body,
                                style: TextStyle(
                                  color: m.isFromCustomer
                                      ? Colors.white
                                      : taza.ink,
                                  fontSize: 13.5,
                                ),
                              ),
                            ),
                          );
                        },
                      ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 8, 14, 18),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _msgCtrl,
                    decoration: const InputDecoration(
                      hintText: 'Leave at door, call on arrival...',
                      isDense: true,
                    ),
                    onSubmitted: (_) => _send(),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(
                  onPressed: _sending ? null : _send,
                  style: IconButton.styleFrom(
                    backgroundColor: taza.brand,
                    foregroundColor: Colors.white,
                  ),
                  icon: const Icon(Icons.send_rounded, size: 19),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
