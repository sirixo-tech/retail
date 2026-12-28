import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:speech_to_text/speech_to_text.dart';
import '../core/error_humanizer.dart';
import '../core/formatters.dart';
import '../core/models.dart';
import '../core/theme.dart';
import '../core/user_toast.dart';
import '../features/cart/cart_checkout_screen.dart';
import '../features/orders/live_tracking_screen.dart';
import '../features/search/global_search_screen.dart';
import '../features/store/storefront_screen.dart';
import '../state/app_state.dart';
import 'common_widgets.dart';

bool _isFlutterTestBinding() => tazaIsTestBinding();

/// Testable abstraction over device Speech-to-Text (`speech_to_text`) and
/// Text-to-Speech (`flutter_tts`) (F-33).
abstract class VoiceSpeechBridge {
  Future<bool> initializeStt({
    required void Function(String status) onStatus,
    required void Function(String message, bool permanent) onError,
  });

  Future<void> startListening({
    required void Function(String recognizedWords, bool isFinal) onResult,
  });

  Future<void> stopListening();

  Future<void> speak(String text);

  Future<void> stopSpeaking();

  Future<void> dispose();
}

/// Real device STT + TTS bridge backed by `speech_to_text` and `flutter_tts`.
/// Gracefully handles permission denials, unavailable services, and headless
/// widget test environments without throwing uncaught platform exceptions.
class DeviceVoiceSpeechBridge implements VoiceSpeechBridge {
  SpeechToText? _stt;
  FlutterTts? _tts;
  bool _sttInitialized = false;
  bool _ttsConfigured = false;

  @override
  Future<bool> initializeStt({
    required void Function(String status) onStatus,
    required void Function(String message, bool permanent) onError,
  }) async {
    if (_isFlutterTestBinding()) return false;
    try {
      final stt = _stt ??= SpeechToText();
      if (_sttInitialized && stt.isAvailable) return true;
      final available = await stt.initialize(
        onStatus: onStatus,
        onError: (err) => onError(err.errorMsg, err.permanent),
      );
      _sttInitialized = available;
      return available;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<void> startListening({
    required void Function(String recognizedWords, bool isFinal) onResult,
  }) async {
    final stt = _stt;
    if (stt == null || !_sttInitialized) return;
    try {
      await stt.listen(
        onResult: (result) {
          onResult(result.recognizedWords, result.finalResult);
        },
        listenOptions: SpeechListenOptions(
          partialResults: true,
          cancelOnError: true,
          listenMode: ListenMode.confirmation,
          listenFor: const Duration(seconds: 20),
          pauseFor: const Duration(seconds: 3),
        ),
      );
    } catch (_) {}
  }

  @override
  Future<void> stopListening() async {
    final stt = _stt;
    if (stt == null) return;
    try {
      if (stt.isListening) {
        await stt.stop();
      }
    } catch (_) {}
  }

  @override
  Future<void> speak(String text) async {
    final cleaned = text.trim();
    if (cleaned.isEmpty || _isFlutterTestBinding()) return;
    try {
      final tts = _tts ??= FlutterTts();
      if (!_ttsConfigured) {
        _ttsConfigured = true;
        await tts.setLanguage('en-IN');
        await tts.setSpeechRate(0.5);
        await tts.setVolume(1.0);
        await tts.setPitch(1.0);
      }
      await tts.stop();
      await tts.speak(cleaned);
    } catch (_) {}
  }

  @override
  Future<void> stopSpeaking() async {
    final tts = _tts;
    if (tts == null) return;
    try {
      await tts.stop();
    } catch (_) {}
  }

  @override
  Future<void> dispose() async {
    await stopListening();
    await stopSpeaking();
  }
}

/// Crisp circular frosted button containing **5 animated vertical waveform bars**
/// (`|||||`) matching Images 1 & 3. Automatically pauses repeating ticks inside
/// `TestWidgetsFlutterBinding` unless [forceAnimateInTests] is true so widget
/// tests using `pumpAndSettle()` never time out!
class AnimatedVoiceWaveButton extends StatefulWidget {
  const AnimatedVoiceWaveButton({
    super.key,
    required this.onTap,
    this.size = 48.0,
    this.animate = true,
    this.forceAnimateInTests = false,
    this.backgroundColor,
    this.borderColor,
    this.barColor,
    this.tooltip = 'Voice Shopping Assistant',
  });

  final VoidCallback onTap;
  final double size;
  final bool animate;
  final bool forceAnimateInTests;
  final Color? backgroundColor;
  final Color? borderColor;
  final Color? barColor;
  final String tooltip;

  @override
  State<AnimatedVoiceWaveButton> createState() =>
      _AnimatedVoiceWaveButtonState();
}

class _AnimatedVoiceWaveButtonState extends State<AnimatedVoiceWaveButton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  bool get _shouldAnimate =>
      widget.animate &&
      (widget.forceAnimateInTests || !_isFlutterTestBinding());

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    );
    if (_shouldAnimate) {
      _ctrl.repeat();
    }
  }

  @override
  void didUpdateWidget(covariant AnimatedVoiceWaveButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_shouldAnimate && !_ctrl.isAnimating) {
      _ctrl.repeat();
    } else if (!_shouldAnimate && _ctrl.isAnimating) {
      _ctrl.stop();
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final bg = widget.backgroundColor ??
        (taza.isDark
            ? taza.surface
            : Colors.white.withValues(alpha: 0.92));
    final border = widget.borderColor ??
        (taza.isDark ? taza.border : Colors.white.withValues(alpha: 0.85));
    final barColor = widget.barColor ?? taza.ink;

    return Tooltip(
      message: widget.tooltip,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: () {
            HapticFeedback.lightImpact();
            widget.onTap();
          },
          borderRadius: BorderRadius.circular(99),
          child: Container(
            width: widget.size,
            height: widget.size,
            decoration: BoxDecoration(
              color: bg,
              shape: BoxShape.circle,
              border: Border.all(color: border, width: 1.1),
              boxShadow: [
                BoxShadow(
                  color: Colors.black
                      .withValues(alpha: taza.isDark ? 0.24 : 0.07),
                  blurRadius: 10,
                  offset: const Offset(0, 3),
                ),
              ],
            ),
            alignment: Alignment.center,
            child: AnimatedBuilder(
              animation: _ctrl,
              builder: (_, _) => CustomPaint(
                size: Size(widget.size * 0.46, widget.size * 0.44),
                painter: _VoiceWaveBarsPainter(
                  phase: _ctrl.value * math.pi * 2,
                  color: barColor,
                  animated: _shouldAnimate,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _VoiceWaveBarsPainter extends CustomPainter {
  const _VoiceWaveBarsPainter({
    required this.phase,
    required this.color,
    required this.animated,
  });

  final double phase;
  final Color color;
  final bool animated;

  static const List<double> _baseHeights = [0.36, 0.70, 1.0, 0.70, 0.36];
  static const List<double> _phaseOffsets = [0.0, 0.9, 1.8, 2.7, 3.6];

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.fill;

    const count = 5;
    final barWidth = (size.width / (count * 1.95)).clamp(1.8, 2.8);
    final totalBarsWidth = barWidth * count;
    final gap = (size.width - totalBarsWidth) / (count - 1);
    final centerY = size.height / 2;

    for (var i = 0; i < count; i++) {
      final base = _baseHeights[i];
      final osc = animated
          ? (0.16 * math.sin(phase + _phaseOffsets[i]))
          : 0.0;
      final hFraction = (base + osc).clamp(0.24, 1.0);
      final h = size.height * hFraction;
      final left = i * (barWidth + gap);
      final top = centerY - h / 2;

      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(left, top, barWidth, h),
          Radius.circular(barWidth / 2),
        ),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _VoiceWaveBarsPainter oldDelegate) =>
      oldDelegate.phase != phase ||
      oldDelegate.color != color ||
      oldDelegate.animated != animated;
}

/// Opens the full backend-powered Taza Voice Shopping Assistant bottom sheet,
/// matching Web Storefront's `StorefrontVoiceAgent` contract (`GET /public/ai/status`
/// & `POST /public/stores/{slug}/voice-agent`).
Future<void> showTazaVoiceAssistantSheet(
  BuildContext context, {
  void Function(String query)? onSearch,
  VoidCallback? onClearSearch,
  void Function(String category)? onFilterCategory,
  VoidCallback? onOpenSupport,
  VoiceSpeechBridge? speechBridge,
}) async {
  final state = AppStateScope.of(context);
  final store = state.activeStore ??
      (state.nearbyStores.isNotEmpty ? state.nearbyStores.first : null);
  if (store == null) {
    UserToast.info('Discovering nearby store before launching voice assistant.');
    return;
  }

  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _TazaVoiceAssistantSheet(
      store: store,
      parentContext: context,
      onSearch: onSearch,
      onClearSearch: onClearSearch,
      onFilterCategory: onFilterCategory,
      onOpenSupport: onOpenSupport,
      speechBridge: speechBridge,
    ),
  );
}

class _TazaVoiceAssistantSheet extends StatefulWidget {
  const _TazaVoiceAssistantSheet({
    required this.store,
    required this.parentContext,
    this.onSearch,
    this.onClearSearch,
    this.onFilterCategory,
    this.onOpenSupport,
    this.speechBridge,
  });

  final MarketplaceStore store;
  final BuildContext parentContext;
  final void Function(String query)? onSearch;
  final VoidCallback? onClearSearch;
  final void Function(String category)? onFilterCategory;
  final VoidCallback? onOpenSupport;
  final VoiceSpeechBridge? speechBridge;

  @override
  State<_TazaVoiceAssistantSheet> createState() =>
      _TazaVoiceAssistantSheetState();
}

class _TazaVoiceAssistantSheetState extends State<_TazaVoiceAssistantSheet>
    with SingleTickerProviderStateMixin {
  final TextEditingController _inputCtrl = TextEditingController();
  final FocusNode _inputFocus = FocusNode();
  late final AnimationController _orbCtrl;
  late final VoiceSpeechBridge _speech;
  late final bool _ownsSpeechBridge;

  bool _ttsEnabled = true;
  bool _keepSpeakingOnDispose = false;
  bool _listening = false;
  bool _loading = false;
  String? _livePartialTranscript;
  String? _micFallbackNotice;
  String? _transcript;
  String? _reply;
  String? _error;
  List<VoiceMatchedProduct> _matchedProducts = const [];
  final Set<String> _addedProductIds = <String>{};

  bool get _allowContinuousAnim => !_isFlutterTestBinding();

  @override
  void initState() {
    super.initState();
    _ownsSpeechBridge = widget.speechBridge == null;
    _speech = widget.speechBridge ?? DeviceVoiceSpeechBridge();
    _orbCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    );
    if (_allowContinuousAnim) {
      _orbCtrl.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    if (_keepSpeakingOnDispose) {
      unawaited(_speech.stopListening());
    } else if (_ownsSpeechBridge) {
      unawaited(_speech.dispose());
    } else {
      unawaited(_speech.stopListening());
      unawaited(_speech.stopSpeaking());
    }
    _orbCtrl.dispose();
    _inputFocus.dispose();
    _inputCtrl.dispose();
    super.dispose();
  }

  Future<void> _toggleMicrophone() async {
    if (_loading) return;
    HapticFeedback.selectionClick();

    if (_listening) {
      await _speech.stopListening();
      if (!mounted) return;
      final spoken = _livePartialTranscript?.trim() ?? _inputCtrl.text.trim();
      setState(() {
        _listening = false;
        _livePartialTranscript = null;
      });
      if (spoken.isNotEmpty) {
        await _submitCommand(spoken);
      }
      return;
    }

    await _speech.stopSpeaking();
    final available = await _speech.initializeStt(
      onStatus: (status) {
        if (!mounted) return;
        final lower = status.toLowerCase();
        if (lower == 'done' || lower == 'notlistening') {
          if (_listening) {
            setState(() => _listening = false);
          }
        }
      },
      onError: (msg, permanent) {
        if (!mounted) return;
        setState(() {
          _listening = false;
          _micFallbackNotice =
              'Voice capture stopped ($msg). You can type your request below.';
        });
      },
    );

    if (!mounted) return;
    if (!available) {
      setState(() {
        _listening = false;
        _micFallbackNotice =
            'Microphone permission denied or speech recognition unavailable. Type your request below instead.';
      });
      _inputFocus.requestFocus();
      return;
    }

    setState(() {
      _listening = true;
      _micFallbackNotice = null;
      _livePartialTranscript = null;
      _error = null;
    });

    await _speech.startListening(
      onResult: (words, isFinal) {
        if (!mounted) return;
        final cleaned = words.trim();
        setState(() {
          _livePartialTranscript = cleaned;
          if (cleaned.isNotEmpty) {
            _inputCtrl.text = cleaned;
            _inputCtrl.selection =
                TextSelection.collapsed(offset: cleaned.length);
          }
        });
        if (isFinal) {
          unawaited(_speech.stopListening());
          setState(() => _listening = false);
          if (cleaned.isNotEmpty && !_loading) {
            unawaited(_submitCommand(cleaned));
          }
        }
      },
    );
  }

  List<String> _buildQuickSuggestions(AppState state) {
    final suggestions = <String>[];
    final cats = state.activeStoreDetail?.categories ?? const <StoreCategory>[];
    if (cats.isNotEmpty) {
      suggestions.add('Find ${cats.first.name}');
    }
    final items = state.activeStoreItems;
    if (items.isNotEmpty) {
      final firstItem = items.firstWhere(
        (i) => i.inStock,
        orElse: () => items.first,
      );
      suggestions.add('Add ${firstItem.name}');
    }
    suggestions.add('Open my cart');
    suggestions.add('Track my order');
    return suggestions;
  }

  ProductItem _resolveProductForCart(
    AppState state,
    String productId, {
    String? fallbackName,
    VoiceMatchedProduct? matched,
  }) {
    for (final item in state.activeStoreItems) {
      if (item.id == productId) return item;
      for (final v in item.variants) {
        if (v.itemId == productId) {
          return item.copyWith(
            id: v.itemId,
            sellingPricePaise: v.sellingPricePaise,
            mrpPaise: v.mrpPaise,
            variantLabel: v.label,
            unitShort: v.unitShort ?? v.label,
            imageUrl: v.imageUrl ?? item.imageUrl,
          );
        }
      }
    }
    if (matched != null) {
      return ProductItem(
        id: matched.id,
        storeId: widget.store.id,
        storeSlug: widget.store.slug,
        storeName: widget.store.name,
        name: matched.name,
        sellingPricePaise: matched.pricePaise ?? 0,
        mrpPaise: matched.mrpPaise,
        category: matched.category,
        imageUrl: matched.imageUrl,
        inStock: true,
      );
    }
    return ProductItem(
      id: productId,
      storeId: widget.store.id,
      storeSlug: widget.store.slug,
      storeName: widget.store.name,
      name: fallbackName ?? 'Item',
      sellingPricePaise: 0,
      inStock: true,
    );
  }

  VoiceMatchedProduct _enrichMatched(AppState state, VoiceMatchedProduct p) {
    for (final item in state.activeStoreItems) {
      if (item.id == p.id) {
        return VoiceMatchedProduct(
          id: p.id,
          name: p.name.isNotEmpty ? p.name : item.name,
          pricePaise: p.pricePaise ?? item.sellingPricePaise,
          mrpPaise: p.mrpPaise ?? item.mrpPaise,
          category: p.category ?? item.category,
          imageUrl: p.imageUrl ?? item.imageUrl,
        );
      }
    }
    return p;
  }

  static bool _isNavigationAction(VoiceAction act) {
    switch (act.type) {
      case 'search':
        return (act.query?.trim().isNotEmpty ?? false);
      case 'filter_category':
        return (act.category?.trim().isNotEmpty ?? false);
      case 'open_cart':
      case 'open_support':
      case 'track_order':
        return true;
      default:
        return false;
    }
  }

  Future<void> _submitCommand(String raw) async {
    final cmd = raw.trim();
    if (cmd.isEmpty) return;
    final state = AppStateScope.of(context);

    await _speech.stopListening();
    if (!mounted) return;

    _keepSpeakingOnDispose = false;
    setState(() {
      _loading = true;
      _listening = false;
      _livePartialTranscript = null;
      _error = null;
      _transcript = cmd;
    });

    try {
      final res = await state.api.sendVoiceCommand(widget.store.slug, cmd);
      if (!mounted) return;
      final enriched =
          res.matchedProducts.map((p) => _enrichMatched(state, p)).toList();
      setState(() {
        _reply = res.reply;
        _matchedProducts = enriched;
        _loading = false;
      });
      _inputCtrl.clear();
      if (_ttsEnabled) {
        final toSpeak = (res.spokenReply != null && res.spokenReply!.trim().isNotEmpty)
            ? res.spokenReply!.trim()
            : res.reply.trim();
        if (toSpeak.isNotEmpty) {
          unawaited(_speech.speak(toSpeak));
        }
      }
      await _dispatchActions(state, res.actions, enriched);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = UserErrorHumanizer.humanize(e);
        _loading = false;
      });
    }
  }

  Future<void> _dispatchActions(
    AppState state,
    List<VoiceAction> actions,
    List<VoiceMatchedProduct> matched,
  ) async {
    // Partition state-mutating actions ahead of any navigation pop so
    // `Navigator.of(context).pop()` never unmounts the sheet and aborts
    // subsequent `add_to_cart` / `clear_search` actions.
    final nonNavActions = <VoiceAction>[];
    VoiceAction? finalNavAction;
    for (final act in actions) {
      if (_isNavigationAction(act)) {
        finalNavAction = act;
      } else {
        nonNavActions.add(act);
      }
    }

    for (final act in nonNavActions) {
      if (!mounted) return;
      switch (act.type) {
        case 'clear_search':
          widget.onClearSearch?.call();
          UserToast.info('Showing all products');
          break;

        case 'add_to_cart':
          final targetId = act.productId;
          if (targetId != null && targetId.isNotEmpty) {
            VoiceMatchedProduct? matchedItem;
            for (final m in matched) {
              if (m.id == targetId) {
                matchedItem = m;
                break;
              }
            }
            final item = _resolveProductForCart(
              state,
              targetId,
              fallbackName: act.itemName,
              matched: matchedItem,
            );
            final added = await addItemWithStoreGuard(
              context: context,
              appState: state,
              item: item,
              store: widget.store,
              qty: act.qty,
            );
            if (!mounted) return;
            if (added) {
              setState(() => _addedProductIds.add(targetId));
              UserToast.success('Added ${item.name} to cart');
            }
          }
          break;
      }
    }

    if (finalNavAction == null || !mounted) return;

    // Keep TTS speaking as the sheet pops into Search / Cart / Category / Tracking.
    _keepSpeakingOnDispose = true;
    switch (finalNavAction.type) {
      case 'search':
        final q = finalNavAction.query!.trim();
        Navigator.of(context).pop();
        if (widget.onSearch != null) {
          widget.onSearch!(q);
        } else if (widget.parentContext.mounted) {
          Navigator.of(widget.parentContext).push(
            MaterialPageRoute<void>(
              builder: (_) => GlobalSearchScreen(initialQuery: q),
            ),
          );
        }
        break;

      case 'filter_category':
        final cat = finalNavAction.category!.trim();
        Navigator.of(context).pop();
        if (widget.onFilterCategory != null) {
          widget.onFilterCategory!(cat);
        } else if (widget.parentContext.mounted) {
          Navigator.of(widget.parentContext).push(
            MaterialPageRoute<void>(
              builder: (_) => StorefrontScreen(
                store: widget.store,
                initialCategory: cat,
              ),
            ),
          );
        }
        break;

      case 'open_cart':
        Navigator.of(context).pop();
        if (widget.parentContext.mounted) {
          Navigator.of(widget.parentContext).push(
            MaterialPageRoute<void>(
              builder: (_) => const CartCheckoutScreen(isStandalone: true),
            ),
          );
        }
        break;

      case 'open_support':
        Navigator.of(context).pop();
        if (widget.onOpenSupport != null) {
          widget.onOpenSupport!();
        } else {
          state.setTabIndex(4);
        }
        break;

      case 'track_order':
        Navigator.of(context).pop();
        final orderNum = finalNavAction.orderNumber?.trim();
        if (orderNum != null &&
            orderNum.isNotEmpty &&
            widget.parentContext.mounted) {
          Navigator.of(widget.parentContext).push(
            MaterialPageRoute<void>(
              builder: (_) => LiveTrackingScreen(orderNumber: orderNum),
            ),
          );
        } else if (state.activeOrder != null && widget.parentContext.mounted) {
          final active = state.activeOrder!;
          Navigator.of(widget.parentContext).push(
            MaterialPageRoute<void>(
              builder: (_) => LiveTrackingScreen(
                orderNumber: active.number,
                trackingToken: active.trackingToken,
                initialSummary: active,
              ),
            ),
          );
        } else {
          state.setTabIndex(3);
        }
        break;
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final aiStatus = state.aiStatus;
    final storeAllowsVoice = state.activeStoreDetail?.voiceSearchEnabled ?? true;
    final isVoiceDisabled =
        (aiStatus != null && !aiStatus.voiceAgentReady) || !storeAllowsVoice;
    final disabledMessage = !storeAllowsVoice
        ? 'Voice assistant is turned off for ${widget.store.name}.'
        : (aiStatus?.message ??
            'Voice assistant is currently disabled in Super Admin AI Settings.');
    final suggestions = _buildQuickSuggestions(state);
    final showMrp = state.showMrpStrike;

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(context).size.height * 0.84,
        ),
        child: Material(
          key: const Key('taza_voice_assistant_sheet'),
          color: taza.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(26)),
          clipBehavior: Clip.antiAlias,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Warm Espresso Frosted Top Header with Luminous Burnt-Orange Rim
                Container(
                  width: double.infinity,
                  decoration: const BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                      colors: [
                        Color(0xFF1F1712),
                        Color(0xFF3A1D12),
                      ],
                    ),
                  ),
                  child: Column(
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(18, 12, 12, 16),
                        child: Column(
                          children: [
                            Container(
                              width: 38,
                              height: 4,
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.25),
                                borderRadius: BorderRadius.circular(99),
                              ),
                            ),
                            const SizedBox(height: 14),
                            Row(
                              children: [
                                // Animated pulsing soundwave orb
                                AnimatedBuilder(
                                  animation: _orbCtrl,
                                  builder: (_, _) {
                                    final scale = _listening
                                        ? 1.0 + _orbCtrl.value * 0.10
                                        : 1.0 + _orbCtrl.value * 0.04;
                                    return Transform.scale(
                                      scale: scale,
                                      child: Container(
                                        width: 44,
                                        height: 44,
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          gradient: const LinearGradient(
                                            begin: Alignment.topLeft,
                                            end: Alignment.bottomRight,
                                            colors: [
                                              TazaColors.brandGlow,
                                              TazaColors.brandBurntOrange,
                                            ],
                                          ),
                                          boxShadow: [
                                            BoxShadow(
                                              color: TazaColors.brandBurntOrange
                                                  .withValues(
                                                alpha: _listening ? 0.55 : 0.30,
                                              ),
                                              blurRadius:
                                                  _listening ? 18 : 10,
                                            ),
                                          ],
                                        ),
                                        alignment: Alignment.center,
                                        child: CustomPaint(
                                          size: const Size(20, 18),
                                          painter: _VoiceWaveBarsPainter(
                                            phase: _orbCtrl.value * math.pi * 2,
                                            color: Colors.white,
                                            animated: _allowContinuousAnim,
                                          ),
                                        ),
                                      ),
                                    );
                                  },
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Voice Shopping Assistant',
                                        style: TextStyle(
                                          fontFamily: AppTheme.fontFamily,
                                          fontSize: 16.5,
                                          fontWeight: FontWeight.w800,
                                          color: Colors.white,
                                          letterSpacing: -0.2,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        widget.store.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontFamily: AppTheme.fontFamily,
                                          fontSize: 12,
                                          fontWeight: FontWeight.w500,
                                          color: Colors.white
                                              .withValues(alpha: 0.78),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                IconButton(
                                  key: const Key('voice_agent_tts_toggle'),
                                  tooltip: _ttsEnabled
                                      ? 'Mute voice replies'
                                      : 'Enable voice replies',
                                  onPressed: () {
                                    setState(() => _ttsEnabled = !_ttsEnabled);
                                    if (!_ttsEnabled) {
                                      unawaited(_speech.stopSpeaking());
                                    }
                                  },
                                  icon: Icon(
                                    _ttsEnabled
                                        ? Icons.volume_up_rounded
                                        : Icons.volume_off_rounded,
                                    color: Colors.white.withValues(alpha: 0.9),
                                    size: 20,
                                  ),
                                ),
                                IconButton(
                                  key: const Key('voice_agent_close_btn'),
                                  tooltip: 'Close',
                                  onPressed: () => Navigator.of(context).pop(),
                                  icon: Icon(
                                    Icons.close_rounded,
                                    color: Colors.white.withValues(alpha: 0.9),
                                    size: 21,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      Container(
                        height: 2,
                        width: double.infinity,
                        decoration: const BoxDecoration(
                          gradient: LinearGradient(
                            colors: [
                              Colors.transparent,
                              TazaColors.brandGlow,
                              Colors.transparent,
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),

                // Sheet Body
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 16, 18, 22),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (isVoiceDisabled) ...[
                        Container(
                          key: const Key('voice_agent_disabled_notice'),
                          width: double.infinity,
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: taza.peachSoft,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(
                              color: taza.brand.withValues(alpha: 0.3),
                            ),
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Icon(
                                Icons.info_outline_rounded,
                                color: taza.brand,
                                size: 20,
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Text(
                                  disabledMessage,
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 13,
                                    height: 1.4,
                                    fontWeight: FontWeight.w600,
                                    color: taza.ink,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ] else ...[
                        // Status / Transcript / Reply Area
                        if (_listening)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 12),
                            child: Row(
                              children: [
                                Icon(
                                  Icons.graphic_eq_rounded,
                                  color: taza.brand,
                                  size: 18,
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    (_livePartialTranscript != null &&
                                            _livePartialTranscript!.isNotEmpty)
                                        ? '"$_livePartialTranscript"'
                                        : 'Listening... speak now or tap mic to stop',
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontFamily: AppTheme.fontFamily,
                                      fontSize: 13,
                                      fontWeight: FontWeight.w700,
                                      color: taza.brand,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          )
                        else if (_loading)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 12),
                            child: Row(
                              children: [
                                SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: taza.brand,
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    'Understanding "${_transcript ?? ''}"...',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontFamily: AppTheme.fontFamily,
                                      fontSize: 13,
                                      fontWeight: FontWeight.w600,
                                      color: taza.inkMuted,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),

                        if (_micFallbackNotice != null) ...[
                          Container(
                            key: const Key('voice_agent_mic_fallback'),
                            width: double.infinity,
                            margin: const EdgeInsets.only(bottom: 12),
                            padding: const EdgeInsets.all(11),
                            decoration: BoxDecoration(
                              color: taza.peachSoft,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: taza.brand.withValues(alpha: 0.35),
                              ),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Icon(
                                  Icons.mic_off_rounded,
                                  size: 17,
                                  color: taza.brand,
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    _micFallbackNotice!,
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w600,
                                      color: taza.ink,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],

                        if (_error != null) ...[
                          Container(
                            width: double.infinity,
                            margin: const EdgeInsets.only(bottom: 12),
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              color: taza.isDark
                                  ? const Color(0xFF331B19)
                                  : TazaColors.dealRedSoft,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: taza.dealRed.withValues(alpha: 0.35),
                              ),
                            ),
                            child: Text(
                              _error!,
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: taza.dealRed,
                              ),
                            ),
                          ),
                        ],

                        if (_reply != null && _reply!.isNotEmpty) ...[
                          Container(
                            key: const Key('voice_agent_reply_box'),
                            width: double.infinity,
                            margin: const EdgeInsets.only(bottom: 14),
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: taza.highlightTile,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(color: taza.border),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                if (_transcript != null) ...[
                                  Text(
                                    '"$_transcript"',
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      fontStyle: FontStyle.italic,
                                      color: taza.inkMuted,
                                    ),
                                  ),
                                  const SizedBox(height: 4),
                                ],
                                Text(
                                  _reply!,
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 14,
                                    fontWeight: FontWeight.w700,
                                    color: taza.ink,
                                    height: 1.35,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],

                        // Matched Products Cards (with #EAE6DF thumbnail, Strikeout MRP & + Add!)
                        if (_matchedProducts.isNotEmpty) ...[
                          Text(
                            'Matched items',
                            style: TazaType.sectionTitle(
                              size: 14,
                              color: taza.ink,
                            ),
                          ),
                          const SizedBox(height: 8),
                          for (final p in _matchedProducts.take(4))
                            _VoiceMatchedProductRow(
                              product: p,
                              showMrpStrike: showMrp,
                              added: _addedProductIds.contains(p.id),
                              onAdd: () async {
                                final resolved = _resolveProductForCart(
                                  state,
                                  p.id,
                                  matched: p,
                                );
                                final added = await addItemWithStoreGuard(
                                  context: context,
                                  appState: state,
                                  item: resolved,
                                  store: widget.store,
                                );
                                if (!mounted || !added) return;
                                setState(() => _addedProductIds.add(p.id));
                                UserToast.success(
                                  'Added ${resolved.name} to cart',
                                );
                              },
                            ),
                          const SizedBox(height: 10),
                        ],

                        // Interactive Command Input + Mic + Submit Row
                        Row(
                          children: [
                            Expanded(
                              child: TextField(
                                key: const Key('voice_agent_input'),
                                controller: _inputCtrl,
                                focusNode: _inputFocus,
                                enabled: !_loading,
                                textInputAction: TextInputAction.send,
                                onSubmitted: _submitCommand,
                                decoration: InputDecoration(
                                  hintText: 'Say or type what you need...',
                                  isDense: true,
                                  contentPadding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 12,
                                  ),
                                  suffixIcon: IconButton(
                                    key: const Key('voice_agent_send_btn'),
                                    onPressed: _loading
                                        ? null
                                        : () => _submitCommand(_inputCtrl.text),
                                    icon: Icon(
                                      Icons.arrow_upward_rounded,
                                      color: taza.brand,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(width: 10),
                            InkWell(
                              key: const Key('voice_agent_mic_btn'),
                              onTap: _loading ? null : _toggleMicrophone,
                              borderRadius: BorderRadius.circular(99),
                              child: AnimatedContainer(
                                duration: const Duration(milliseconds: 200),
                                width: 46,
                                height: 46,
                                decoration: BoxDecoration(
                                  color: _listening
                                      ? taza.brand
                                      : taza.peachSoft,
                                  shape: BoxShape.circle,
                                  border: Border.all(
                                    color: _listening
                                        ? taza.brand
                                        : taza.brand.withValues(alpha: 0.3),
                                  ),
                                ),
                                child: Icon(
                                  _listening
                                      ? Icons.mic_rounded
                                      : Icons.mic_none_rounded,
                                  color: _listening ? Colors.white : taza.brand,
                                  size: 22,
                                ),
                              ),
                            ),
                          ],
                        ),

                        const SizedBox(height: 14),

                        // Quick Suggestion Pills from real store categories & items
                        Text(
                          'Try asking',
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: taza.inkMuted,
                          ),
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: suggestions.map((label) {
                            return InkWell(
                              key: Key('voice_suggestion_$label'),
                              onTap: _loading
                                  ? null
                                  : () => _submitCommand(label),
                              borderRadius: BorderRadius.circular(99),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 12,
                                  vertical: 8,
                                ),
                                decoration: BoxDecoration(
                                  color: taza.canvas,
                                  borderRadius: BorderRadius.circular(99),
                                  border: Border.all(color: taza.border),
                                ),
                                child: Text(
                                  label,
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w600,
                                    color: taza.ink,
                                  ),
                                ),
                              ),
                            );
                          }).toList(),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _VoiceMatchedProductRow extends StatelessWidget {
  const _VoiceMatchedProductRow({
    required this.product,
    required this.showMrpStrike,
    required this.added,
    required this.onAdd,
  });

  final VoiceMatchedProduct product;
  final bool showMrpStrike;
  final bool added;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    final hasMrp = showMrpStrike &&
        product.mrpPaise != null &&
        product.pricePaise != null &&
        product.mrpPaise! > product.pricePaise!;

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: taza.canvas,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: taza.border),
      ),
      child: Row(
        children: [
          NetworkProductImage(
            imageUrl: product.imageUrl,
            width: 46,
            height: 46,
            fit: BoxFit.cover,
            borderRadius: BorderRadius.circular(10),
            backgroundColor: taza.pedestal,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  product.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: AppTheme.fontFamily,
                    fontSize: 13.5,
                    fontWeight: FontWeight.w700,
                    color: taza.ink,
                  ),
                ),
                const SizedBox(height: 3),
                Row(
                  children: [
                    if (product.pricePaise != null)
                      Text(
                        formatPaise(product.pricePaise!),
                        style: TazaType.price(size: 13.5, color: taza.ink),
                      ),
                    if (hasMrp) ...[
                      const SizedBox(width: 6),
                      Text(
                        formatPaise(product.mrpPaise!),
                        key: Key('voice_matched_mrp_${product.id}'),
                        style: TazaType.mrp(size: 11.5, color: taza.inkMuted),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          SizedBox(
            height: 34,
            child: FilledButton.icon(
              key: Key('voice_matched_add_${product.id}'),
              onPressed: onAdd,
              style: FilledButton.styleFrom(
                backgroundColor: added ? taza.mintBorder : taza.brand,
                minimumSize: const Size(0, 34),
                padding: const EdgeInsets.symmetric(horizontal: 12),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
                textStyle: TextStyle(
                  fontFamily: AppTheme.fontFamily,
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                ),
              ),
              icon: Icon(
                added ? Icons.check_rounded : Icons.add_rounded,
                size: 15,
              ),
              label: Text(added ? 'Added' : 'Add'),
            ),
          ),
        ],
      ),
    );
  }
}
