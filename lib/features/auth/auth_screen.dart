import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';
import '../../core/formatters.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/common_widgets.dart';
import '../profile/about_us_screen.dart';

/// Taza Unified Global Shopper Auth (Exact Reference Images 1 & 2):
/// - Step 1 (`Log in or sign up`): blush-cream hero with warm editorial grocery
///   bag artwork, 3 floating white value pills, elevated white bottom sheet with
///   `+91 | Enter 10-digit number`, adaptive `Continue` button, Email/Register sheet,
///   and Super Admin Google Login button (strictly hidden unless enabled!).
/// - Step 2 (`Verify with OTP`): warm cream full-screen OTP step with `Step 2 of 2`,
///   `Edit number`, 6 square rounded-xl OTP boxes with dot placeholders, auto-advance,
///   backspace, 6-digit paste, auto-verify on 6th digit, SMS pill (+ Dev OTP pill in dev),
///   live tabular Resend OTP countdown, and `Verify` button.
class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key, this.onAuthenticated, this.allowBack = false});

  final VoidCallback? onAuthenticated;
  final bool allowBack;

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  static const int _kOtpLength = 6;
  static const int _kResendCooldownSeconds = 30;

  bool _busy = false;
  bool _isOtpStep = false;
  String? _devOtp;
  String _sentPhone = '';
  int _resendSeconds = 0;
  Timer? _resendTimer;

  final TextEditingController _phoneCtrl = TextEditingController();
  late final List<TextEditingController> _otpCtrls;
  late final List<FocusNode> _otpFocusNodes;
  late final TapGestureRecognizer _termsTapRecognizer;
  late final TapGestureRecognizer _privacyTapRecognizer;

  @override
  void initState() {
    super.initState();
    _otpCtrls = List.generate(_kOtpLength, (_) => TextEditingController());
    _otpFocusNodes = List.generate(_kOtpLength, (_) => FocusNode());
    _termsTapRecognizer = TapGestureRecognizer()
      ..onTap = () {
        if (mounted) AboutUsScreen.openTerms(context);
      };
    _privacyTapRecognizer = TapGestureRecognizer()
      ..onTap = () {
        if (mounted) AboutUsScreen.openPrivacyPolicy(context);
      };
    for (final node in _otpFocusNodes) {
      node.addListener(_onOtpFocusChange);
    }
    _phoneCtrl.addListener(_onPhoneChanged);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final state = AppStateScope.of(context);
      if (state.googleAuthConfig == null) {
        state.refreshPlatformConfigs();
      } else if (state.authMethods == null) {
        state.refreshAuthMethods();
      }
    });
  }

  void _onPhoneChanged() {
    if (mounted) setState(() {});
  }

  void _onOtpFocusChange() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _resendTimer?.cancel();
    _termsTapRecognizer.dispose();
    _privacyTapRecognizer.dispose();
    _phoneCtrl.removeListener(_onPhoneChanged);
    _phoneCtrl.dispose();
    for (var i = 0; i < _kOtpLength; i++) {
      _otpFocusNodes[i].removeListener(_onOtpFocusChange);
      _otpFocusNodes[i].dispose();
      _otpCtrls[i].dispose();
    }
    super.dispose();
  }

  String get _currentPhoneDigits => cleanPhoneDigits(_phoneCtrl.text);
  bool get _isPhoneReady => _currentPhoneDigits.length == 10;

  String get _currentOtp =>
      _otpCtrls.map((c) => c.text.trim()).join();
  bool get _isOtpReady => _currentOtp.length == _kOtpLength;

  String _formatIndianPhone(String digits10) {
    final cleaned = cleanPhoneDigits(digits10);
    if (cleaned.length == 10) {
      return '+91 ${cleaned.substring(0, 5)} ${cleaned.substring(5)}';
    }
    return '+91 $cleaned';
  }

  void _startResendCooldown() {
    _resendTimer?.cancel();
    setState(() => _resendSeconds = _kResendCooldownSeconds);
    _resendTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_resendSeconds <= 1) {
        timer.cancel();
        setState(() => _resendSeconds = 0);
      } else {
        setState(() => _resendSeconds--);
      }
    });
  }

  void _clearOtpBoxes() {
    for (final ctrl in _otpCtrls) {
      ctrl.clear();
    }
  }

  void _fillOtpBoxes(String rawDigits, {bool autoVerify = false}) {
    final digits = rawDigits.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return;
    for (var i = 0; i < _kOtpLength; i++) {
      _otpCtrls[i].text = i < digits.length ? digits[i] : '';
    }
    final focusIdx = digits.length.clamp(0, _kOtpLength - 1);
    _otpFocusNodes[focusIdx].requestFocus();
    setState(() {});
    if (autoVerify && _isOtpReady && !_busy) {
      unawaited(_verifyOtp());
    }
  }

  void _onOtpBoxChanged(int index, String value) {
    final digits = value.replaceAll(RegExp(r'\D'), '');

    // Handle 6-digit paste or multi-char autofill in any box
    if (digits.length > 1) {
      _fillOtpBoxes(digits, autoVerify: digits.length >= _kOtpLength);
      return;
    }

    if (digits.isEmpty) {
      _otpCtrls[index].text = '';
      if (index > 0) {
        _otpFocusNodes[index - 1].requestFocus();
      }
      setState(() {});
      return;
    }

    _otpCtrls[index].text = digits;
    _otpCtrls[index].selection = const TextSelection.collapsed(offset: 1);

    if (index < _kOtpLength - 1) {
      _otpFocusNodes[index + 1].requestFocus();
    } else {
      _otpFocusNodes[index].unfocus();
    }
    setState(() {});

    // Auto-verify cleanly when the 6th digit is entered!
    if (_isOtpReady && !_busy) {
      unawaited(_verifyOtp());
    }
  }

  Future<void> _sendOtp({bool isResend = false}) async {
    final phone = isResend ? _sentPhone : _currentPhoneDigits;
    if (phone.length < 10) {
      UserToast.warning('Enter a valid 10-digit mobile number.');
      return;
    }
    setState(() => _busy = true);
    try {
      final state = AppStateScope.of(context);
      final debugOtp = await state.api.requestShopperOtp(phone);
      if (!mounted) return;
      _clearOtpBoxes();
      setState(() {
        _sentPhone = phone;
        _devOtp = (kDebugMode && debugOtp != null && debugOtp.trim().isNotEmpty)
            ? debugOtp.trim()
            : null;
        _isOtpStep = true;
      });
      _startResendCooldown();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _isOtpStep) {
          _otpFocusNodes[0].requestFocus();
        }
      });
      if (kDebugMode && _devOtp != null) {
        UserToast.success('OTP sent (Dev OTP: $_devOtp)');
      } else {
        UserToast.success('6-digit OTP sent to ${_formatIndianPhone(phone)}');
      }
    } catch (e) {
      UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _verifyOtp() async {
    final otp = _currentOtp;
    if (otp.length < _kOtpLength) {
      UserToast.warning('Enter the 6-digit verification code.');
      return;
    }
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final state = AppStateScope.of(context);
      final result = await state.api.verifyShopperOtp(
        phone: _sentPhone.isNotEmpty ? _sentPhone : _currentPhoneDigits,
        otp: otp,
      );
      await state.setAuthSession(result);
      if (!mounted) return;
      UserToast.success('Welcome, ${result.shopper.name}!');
      _finishAuth();
    } catch (e) {
      UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _googleSignIn() async {
    final state = AppStateScope.of(context);
    final cfg = state.googleAuthConfig;
    if (cfg == null || !cfg.enabledForCustomers) {
      UserToast.warning('Google Sign-In is currently disabled.');
      return;
    }

    setState(() => _busy = true);
    try {
      final isIOS = !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;
      final googleSignIn = GoogleSignIn(
        scopes: const ['email', 'profile'],
        clientId: kIsWeb
            ? cfg.webClientId
            : (isIOS ? (cfg.iosClientId ?? cfg.webClientId) : null),
        serverClientId: kIsWeb ? null : cfg.webClientId,
      );
      final account = await googleSignIn.signIn();
      if (account == null) {
        if (mounted) setState(() => _busy = false);
        return;
      }
      final auth = await account.authentication;
      final idToken = auth.idToken;
      if (idToken == null || idToken.isEmpty) {
        UserToast.error('Google Sign-In did not return an ID token.');
        if (mounted) setState(() => _busy = false);
        return;
      }
      final res = await state.api.loginWithGoogle(idToken);
      await state.setAuthSession(res);
      if (!mounted) return;
      UserToast.success('Signed in with Google');
      _finishAuth();
    } catch (e) {
      UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _appleSignIn() async {
    final state = AppStateScope.of(context);
    setState(() => _busy = true);
    try {
      final credential = await SignInWithApple.getAppleIDCredential(
        scopes: [
          AppleIDAuthorizationScopes.email,
          AppleIDAuthorizationScopes.fullName,
        ],
      );
      final identityToken = credential.identityToken;
      if (identityToken == null || identityToken.isEmpty) {
        UserToast.error('Apple Sign-In did not return an identity token.');
        return;
      }
      final nameParts = <String>[
        if (credential.givenName != null &&
            credential.givenName!.trim().isNotEmpty)
          credential.givenName!.trim(),
        if (credential.familyName != null &&
            credential.familyName!.trim().isNotEmpty)
          credential.familyName!.trim(),
      ];
      final fullName = nameParts.isEmpty ? null : nameParts.join(' ');
      await state.signInWithApple(
        identityToken: identityToken,
        authorizationCode: credential.authorizationCode,
        name: fullName,
        email: credential.email,
      );
      if (!mounted) return;
      UserToast.success('Signed in with Apple');
      _finishAuth();
    } on SignInWithAppleAuthorizationException catch (e) {
      if (e.code == AuthorizationErrorCode.canceled) {
        return;
      }
      UserToast.error(e.message.isNotEmpty ? e.message : 'Apple Sign-In failed.');
    } catch (e) {
      UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _skipAsGuest() async {
    final state = AppStateScope.of(context);
    await state.continueAsGuest();
    if (!mounted) return;
    UserToast.info('Continuing as Guest');
    _finishAuth();
  }

  void _returnToPhoneStep() {
    _resendTimer?.cancel();
    setState(() {
      _isOtpStep = false;
      _resendSeconds = 0;
    });
  }

  void _finishAuth() {
    if (widget.onAuthenticated != null) {
      widget.onAuthenticated!();
    } else if (widget.allowBack && Navigator.of(context).canPop()) {
      Navigator.of(context).pop(true);
    }
  }

  Future<void> _openEmailAuthSheet({required bool registerMode}) async {
    final signedIn = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _EmailAuthSheet(initialRegisterMode: registerMode),
    );
    if (signedIn == true && mounted) {
      _finishAuth();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_isOtpStep) {
      return _buildOtpStep(context);
    }
    return _buildLoginStep(context);
  }

  // ===========================================================================
  // STEP 1 — Image 1 Reference (`Log in or sign up`)
  // ===========================================================================
  Widget _buildLoginStep(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final store = state.activeStore;
    final detail = state.activeStoreDetail;
    final brandName = (store?.name.trim().isNotEmpty == true)
        ? store!.name.trim()
        : 'SelfX Shop';

    final promiseLabel = formatEtaOrNull(
      store?.etaMinutes,
      fallbackLabel:
          detail?.deliveryPromiseLabel ?? store?.deliveryPromiseLabel,
    );
    final subtitleText = promiseLabel != null
        ? 'Delivered in $promiseLabel straight to your door.'
        : 'Everything you need, delivered straight to your door.';

    final showEasyReturns = detail?.returnPolicy.enabled != false;

    final authMethods = state.authMethods ?? const PublicAuthMethods();
    final showPhoneOtp = authMethods.phoneOtp;
    final showEmailPassword = authMethods.emailPassword;

    final googleCfg = state.googleAuthConfig;
    final isAndroid =
        !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
    final isIOS = !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;
    final showGoogleLogin = googleCfg != null &&
        googleCfg.isAvailableForPlatform(
          isWeb: kIsWeb,
          isAndroid: isAndroid,
          isIOS: isIOS,
        );
    final showAppleLogin = googleCfg != null &&
        googleCfg.shouldShowAppleSignIn(
          isWeb: kIsWeb,
          isIOS: isIOS,
        );
    final showSocialLogins = showGoogleLogin || showAppleLogin;

    final heroBg =
        taza.isDark ? const Color(0xFF241A15) : const Color(0xFFFCEEE7);
    final artCardBg =
        taza.isDark ? const Color(0xFF2E221B) : const Color(0xFFF3E8DE);
    final disabledBtnBg =
        taza.isDark ? const Color(0xFF2B231E) : const Color(0xFFEDEAE4);
    final disabledBtnFg =
        taza.isDark ? taza.inkMuted : const Color(0xFF6B5D52);

    final screenHeight = MediaQuery.of(context).size.height;
    final artHeight = screenHeight < 680 ? 124.0 : 164.0;

    return Scaffold(
      backgroundColor: heroBg,
      body: SafeArea(
        bottom: false,
        child: LayoutBuilder(
          builder: (context, viewportConstraints) {
            final minSheetHeight = (viewportConstraints.maxHeight -
                    (screenHeight < 680 ? 236.0 : 284.0))
                .clamp(0.0, double.infinity);
            return SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  // Top Blush-Cream Hero Section
                  Padding(
                    padding: EdgeInsets.fromLTRB(
                      18,
                      screenHeight < 680 ? 8 : 10,
                      18,
                      screenHeight < 680 ? 12 : 16,
                    ),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 460),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            // Top Bar: Brand Name / Logo on left + White Skip Pill on right
                            Row(
                              children: [
                                if (widget.allowBack &&
                                    Navigator.of(context).canPop()) ...[
                                  InkWell(
                                    onTap: () => Navigator.of(context).pop(),
                                    borderRadius: BorderRadius.circular(99),
                                    child: Container(
                                      width: 36,
                                      height: 36,
                                      decoration: BoxDecoration(
                                        color: taza.surface,
                                        shape: BoxShape.circle,
                                        border: Border.all(color: taza.border),
                                      ),
                                      child: Icon(
                                        Icons.arrow_back_rounded,
                                        size: 18,
                                        color: taza.ink,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                ],
                                if (store?.logoUrl != null &&
                                    store!.logoUrl!.trim().isNotEmpty) ...[
                                  NetworkProductImage(
                                    imageUrl: store.logoUrl,
                                    width: 30,
                                    height: 30,
                                    fit: BoxFit.cover,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  const SizedBox(width: 8),
                                ],
                                Expanded(
                                  child: Text(
                                    brandName,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontFamily: AppTheme.fontFamily,
                                      fontSize: 22,
                                      fontWeight: FontWeight.w900,
                                      letterSpacing: -0.6,
                                      color: taza.isDark
                                          ? taza.ink
                                          : TazaColors.cocoaDeep,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Material(
                                  color: taza.surface,
                                  borderRadius: BorderRadius.circular(99),
                                  child: InkWell(
                                    key: const Key('auth_skip_btn'),
                                    onTap: _busy ? null : _skipAsGuest,
                                    borderRadius: BorderRadius.circular(99),
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 16,
                                        vertical: 8,
                                      ),
                                      decoration: BoxDecoration(
                                        borderRadius: BorderRadius.circular(99),
                                        border: Border.all(
                                          color:
                                              taza.border.withValues(alpha: 0.8),
                                        ),
                                        boxShadow: [
                                          BoxShadow(
                                            color: Colors.black.withValues(
                                              alpha: taza.isDark ? 0.2 : 0.04,
                                            ),
                                            blurRadius: 8,
                                            offset: const Offset(0, 2),
                                          ),
                                        ],
                                      ),
                                      child: Text(
                                        'Skip',
                                        style: TextStyle(
                                          fontFamily: AppTheme.fontFamily,
                                          fontSize: 13.5,
                                          fontWeight: FontWeight.w700,
                                          color: taza.ink,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),

                            SizedBox(height: screenHeight < 680 ? 10 : 16),

                            // Centered Editorial Grocery Bag Hero Card (Image 1)
                            Container(
                              width: double.infinity,
                              height: artHeight,
                              decoration: BoxDecoration(
                                color: artCardBg,
                                borderRadius: BorderRadius.circular(22),
                              ),
                              alignment: Alignment.center,
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                child: CustomPaint(
                                  size: const Size(180, 148),
                                  painter: _EditorialBagHeroPainter(
                                    isDark: taza.isDark,
                                  ),
                                ),
                              ),
                            ),

                            SizedBox(height: screenHeight < 680 ? 10 : 14),

                            // 3 Floating White Value Pills (Image 1)
                            Wrap(
                              alignment: WrapAlignment.center,
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                _ValuePill(
                                  icon: Icons.bolt_rounded,
                                  iconColor: taza.brand,
                                  label: 'Fast delivery',
                                ),
                                _ValuePill(
                                  icon: Icons.local_offer_outlined,
                                  iconColor: taza.mintBorder,
                                  label: 'Best prices',
                                ),
                                if (showEasyReturns)
                                  _ValuePill(
                                    icon: Icons.replay_rounded,
                                    iconColor: taza.isDark
                                        ? taza.ink
                                        : TazaColors.cocoaDeep,
                                    label: 'Easy returns',
                                  ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),

                  // Bottom Crisp White Elevated Sheet (`rounded-t-[28px]`)
                  Container(
                    width: double.infinity,
                    constraints: BoxConstraints(minHeight: minSheetHeight),
                    decoration: BoxDecoration(
                      color: taza.surface,
                      borderRadius: const BorderRadius.vertical(
                        top: Radius.circular(28),
                      ),
                      boxShadow: [
                        BoxShadow(
                          color: Colors.black.withValues(
                            alpha: taza.isDark ? 0.28 : 0.05,
                          ),
                          blurRadius: 20,
                          offset: const Offset(0, -4),
                        ),
                      ],
                    ),
                    child: SafeArea(
                      top: false,
                      child: Center(
                        child: ConstrainedBox(
                          constraints: BoxConstraints(
                            maxWidth: 460,
                            minHeight: minSheetHeight,
                          ),
                          child: Padding(
                            padding: EdgeInsets.fromLTRB(
                              22,
                              screenHeight < 680 ? 18 : 24,
                              22,
                              16,
                            ),
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      'Log in or sign up',
                                      style: TazaType.sectionTitle(
                                        size: 25,
                                        color: taza.ink,
                                      ),
                                    ),
                                    const SizedBox(height: 6),
                                    Text(
                                      subtitleText,
                                      style: TextStyle(
                                        fontFamily: AppTheme.fontFamily,
                                        fontSize: 14,
                                        height: 1.4,
                                        color: taza.inkMuted,
                                      ),
                                    ),
                                    const SizedBox(height: 16),

                                    if (showPhoneOtp) ...[
                                      // Mobile number label + bordered +91 input
                                      Text(
                                        'Mobile number',
                                        style: TextStyle(
                                          fontFamily: AppTheme.fontFamily,
                                          fontSize: 13,
                                          fontWeight: FontWeight.w700,
                                          color: taza.ink,
                                        ),
                                      ),
                                      const SizedBox(height: 8),
                                      Container(
                                        height: 52,
                                        decoration: BoxDecoration(
                                          color: taza.surface,
                                          borderRadius:
                                              BorderRadius.circular(14),
                                          border: Border.all(
                                            color: _isPhoneReady
                                                ? taza.brand
                                                : taza.border,
                                            width: _isPhoneReady ? 1.5 : 1.2,
                                          ),
                                        ),
                                        child: Row(
                                          children: [
                                            Padding(
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                horizontal: 14,
                                              ),
                                              child: Text(
                                                '+91',
                                                style: TazaType.price(
                                                  size: 15.5,
                                                  color: taza.ink,
                                                  weight: FontWeight.w800,
                                                ),
                                              ),
                                            ),
                                            Container(
                                              width: 1,
                                              height: 24,
                                              color: taza.border,
                                            ),
                                            Expanded(
                                              child: TextField(
                                                key: const Key(
                                                  'auth_phone_field',
                                                ),
                                                controller: _phoneCtrl,
                                                keyboardType:
                                                    TextInputType.phone,
                                                textInputAction:
                                                    TextInputAction.done,
                                                onSubmitted: (_) {
                                                  if (_isPhoneReady && !_busy) {
                                                    _sendOtp();
                                                  }
                                                },
                                                inputFormatters: [
                                                  FilteringTextInputFormatter
                                                      .digitsOnly,
                                                  LengthLimitingTextInputFormatter(
                                                    10,
                                                  ),
                                                ],
                                                style: TazaType.price(
                                                  size: 15.5,
                                                  color: taza.ink,
                                                  weight: FontWeight.w600,
                                                ),
                                                decoration: InputDecoration(
                                                  hintText:
                                                      'Enter 10-digit number',
                                                  hintStyle: TextStyle(
                                                    fontFamily:
                                                        AppTheme.fontFamily,
                                                    fontSize: 15,
                                                    fontWeight: FontWeight.w400,
                                                    color: taza.inkMuted,
                                                  ),
                                                  filled: false,
                                                  border: InputBorder.none,
                                                  enabledBorder:
                                                      InputBorder.none,
                                                  focusedBorder:
                                                      InputBorder.none,
                                                  contentPadding:
                                                      const EdgeInsets
                                                          .symmetric(
                                                    horizontal: 14,
                                                    vertical: 14,
                                                  ),
                                                ),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),

                                      const SizedBox(height: 14),

                                      // Continue CTA — muted stone until 10 digits, burnt-orange when ready!
                                      AnimatedContainer(
                                        duration:
                                            const Duration(milliseconds: 220),
                                        width: double.infinity,
                                        height: 52,
                                        decoration: BoxDecoration(
                                          color: _isPhoneReady
                                              ? taza.brand
                                              : disabledBtnBg,
                                          borderRadius:
                                              BorderRadius.circular(14),
                                        ),
                                        child: Material(
                                          color: Colors.transparent,
                                          child: InkWell(
                                            key: const Key('auth_continue_btn'),
                                            onTap: _busy ? null : _sendOtp,
                                            borderRadius:
                                                BorderRadius.circular(14),
                                            child: Center(
                                              child: _busy
                                                  ? const SizedBox(
                                                      width: 22,
                                                      height: 22,
                                                      child:
                                                          CircularProgressIndicator(
                                                        strokeWidth: 2.3,
                                                        color: Colors.white,
                                                      ),
                                                    )
                                                  : Text(
                                                      'Continue',
                                                      style: TextStyle(
                                                        fontFamily:
                                                            AppTheme.fontFamily,
                                                        fontSize: 15.5,
                                                        fontWeight:
                                                            FontWeight.w700,
                                                        color: _isPhoneReady
                                                            ? Colors.white
                                                            : disabledBtnFg,
                                                      ),
                                                    ),
                                            ),
                                          ),
                                        ),
                                      ),

                                      if (showEmailPassword ||
                                          showSocialLogins) ...[
                                        const SizedBox(height: 16),
                                        _buildOrDivider(taza),
                                        const SizedBox(height: 14),
                                      ],
                                    ],

                                    // Email & Password / Create Account tactile buttons
                                    if (showEmailPassword) ...[
                                      if (!showPhoneOtp)
                                        // Phone OTP disabled: elevate Email & Password as primary CTA
                                        SizedBox(
                                          width: double.infinity,
                                          height: 52,
                                          child: FilledButton.icon(
                                            key: const Key(
                                              'auth_email_mode_btn',
                                            ),
                                            onPressed: _busy
                                                ? null
                                                : () => _openEmailAuthSheet(
                                                      registerMode: false,
                                                    ),
                                            style: FilledButton.styleFrom(
                                              backgroundColor: taza.brand,
                                              foregroundColor: Colors.white,
                                              elevation: 0,
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                horizontal: 16,
                                              ),
                                              shape: RoundedRectangleBorder(
                                                borderRadius:
                                                    BorderRadius.circular(14),
                                              ),
                                            ),
                                            icon: const Icon(
                                              Icons.mail_outline_rounded,
                                              size: 20,
                                            ),
                                            label: const Text(
                                              'Sign in with Email & Password',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 15,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                        )
                                      else
                                        SizedBox(
                                          width: double.infinity,
                                          height: 48,
                                          child: OutlinedButton.icon(
                                            key: const Key(
                                              'auth_email_mode_btn',
                                            ),
                                            onPressed: _busy
                                                ? null
                                                : () => _openEmailAuthSheet(
                                                      registerMode: false,
                                                    ),
                                            style: OutlinedButton.styleFrom(
                                              backgroundColor: taza.isDark
                                                  ? taza.highlightTile
                                                  : taza.canvas,
                                              foregroundColor: taza.ink,
                                              elevation: 0,
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                horizontal: 16,
                                              ),
                                              side: BorderSide(
                                                color: taza.isDark
                                                    ? taza.border
                                                    : const Color(0xFFD9CFC4),
                                                width: 1.3,
                                              ),
                                              shape: RoundedRectangleBorder(
                                                borderRadius:
                                                    BorderRadius.circular(14),
                                              ),
                                            ),
                                            icon: Icon(
                                              Icons.mail_outline_rounded,
                                              size: 19,
                                              color: taza.isDark
                                                  ? taza.ink
                                                  : taza.cocoa,
                                            ),
                                            label: const Text(
                                              'Sign in with Email & Password',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 14.5,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                        ),
                                      const SizedBox(height: 10),
                                      SizedBox(
                                        width: double.infinity,
                                        height: 48,
                                        child: FilledButton.tonalIcon(
                                          key: const Key(
                                            'auth_register_mode_btn',
                                          ),
                                          onPressed: _busy
                                              ? null
                                              : () => _openEmailAuthSheet(
                                                    registerMode: true,
                                                  ),
                                          style: FilledButton.styleFrom(
                                            backgroundColor: taza.peachSoft,
                                            foregroundColor: taza.isDark
                                                ? taza.brand
                                                : taza.cocoa,
                                            elevation: 0,
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 16,
                                            ),
                                            side: BorderSide(
                                              color: taza.brand.withValues(
                                                alpha:
                                                    taza.isDark ? 0.48 : 0.30,
                                              ),
                                              width: 1.2,
                                            ),
                                            shape: RoundedRectangleBorder(
                                              borderRadius:
                                                  BorderRadius.circular(14),
                                            ),
                                          ),
                                          icon: const Icon(
                                            Icons.person_add_alt_1_rounded,
                                            size: 19,
                                          ),
                                          label: const Text(
                                            'Create Account',
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                              fontFamily: AppTheme.fontFamily,
                                              fontSize: 14.5,
                                              fontWeight: FontWeight.w700,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ],

                                    // Social Login Section (Google + Apple HIG §4.8 on iOS)
                                    if (showSocialLogins) ...[
                                      if (!showPhoneOtp &&
                                          showEmailPassword) ...[
                                        const SizedBox(height: 16),
                                        _buildOrDivider(taza),
                                        const SizedBox(height: 14),
                                      ] else if (showPhoneOtp &&
                                          showEmailPassword)
                                        const SizedBox(height: 10),
                                      if (showAppleLogin) ...[
                                        SizedBox(
                                          width: double.infinity,
                                          height: 48,
                                          child: ElevatedButton.icon(
                                            key: const Key('auth_apple_btn'),
                                            onPressed:
                                                _busy ? null : _appleSignIn,
                                            style: ElevatedButton.styleFrom(
                                              backgroundColor: taza.isDark
                                                  ? Colors.white
                                                  : Colors.black,
                                              foregroundColor: taza.isDark
                                                  ? Colors.black
                                                  : Colors.white,
                                              elevation: 0,
                                              shape: RoundedRectangleBorder(
                                                borderRadius:
                                                    BorderRadius.circular(14),
                                              ),
                                            ),
                                            icon: const Icon(
                                              Icons.apple_rounded,
                                              size: 22,
                                            ),
                                            label: const Text(
                                              'Continue with Apple',
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 15,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                        ),
                                      ],
                                      if (showGoogleLogin) ...[
                                        if (showAppleLogin)
                                          const SizedBox(height: 10),
                                        SizedBox(
                                          width: double.infinity,
                                          height: 48,
                                          child: OutlinedButton.icon(
                                            key: const Key('auth_google_btn'),
                                            onPressed:
                                                _busy ? null : _googleSignIn,
                                            style: OutlinedButton.styleFrom(
                                              backgroundColor: taza.surface,
                                              foregroundColor: taza.ink,
                                              side: BorderSide(
                                                color: taza.border,
                                                width: 1.2,
                                              ),
                                              shape: RoundedRectangleBorder(
                                                borderRadius:
                                                    BorderRadius.circular(14),
                                              ),
                                            ),
                                            icon: const Icon(
                                              Icons.g_mobiledata_rounded,
                                              size: 26,
                                            ),
                                            label: const Text(
                                              'Continue with Google',
                                              style: TextStyle(
                                                fontFamily: AppTheme.fontFamily,
                                                fontSize: 14.5,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                        ),
                                      ],
                                    ],

                                    if (!showPhoneOtp &&
                                        !showEmailPassword &&
                                        !showSocialLogins) ...[
                                      SizedBox(
                                        width: double.infinity,
                                        height: 48,
                                        child: OutlinedButton.icon(
                                          onPressed:
                                              _busy ? null : _skipAsGuest,
                                          style: OutlinedButton.styleFrom(
                                            backgroundColor: taza.surface,
                                            foregroundColor: taza.ink,
                                            side: BorderSide(
                                              color: taza.border,
                                              width: 1.2,
                                            ),
                                            shape: RoundedRectangleBorder(
                                              borderRadius:
                                                  BorderRadius.circular(14),
                                            ),
                                          ),
                                          icon: const Icon(
                                            Icons.storefront_outlined,
                                            size: 19,
                                          ),
                                          label: const Text(
                                            'Continue as Guest',
                                            style: TextStyle(
                                              fontFamily: AppTheme.fontFamily,
                                              fontSize: 14.5,
                                              fontWeight: FontWeight.w700,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),

                                Padding(
                                  padding: const EdgeInsets.only(top: 16),
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Divider(height: 1, color: taza.border),
                                      const SizedBox(height: 10),
                                      Center(
                                        child: Text.rich(
                                          TextSpan(
                                            style: TextStyle(
                                              fontFamily: AppTheme.fontFamily,
                                              fontSize: 12,
                                              height: 1.45,
                                              color: taza.inkMuted,
                                            ),
                                            children: [
                                              const TextSpan(
                                                text:
                                                    'By continuing, you agree to our ',
                                              ),
                                              TextSpan(
                                                text: 'Terms of Service',
                                                recognizer: _termsTapRecognizer,
                                                style: TextStyle(
                                                  color: taza.isDark
                                                      ? taza.brand
                                                      : taza.cocoa,
                                                  fontWeight: FontWeight.w600,
                                                  decoration:
                                                      TextDecoration.underline,
                                                ),
                                              ),
                                              const TextSpan(text: ' and '),
                                              TextSpan(
                                                text: 'Privacy Policy',
                                                recognizer:
                                                    _privacyTapRecognizer,
                                                style: TextStyle(
                                                  color: taza.isDark
                                                      ? taza.brand
                                                      : taza.cocoa,
                                                  fontWeight: FontWeight.w600,
                                                  decoration:
                                                      TextDecoration.underline,
                                                ),
                                              ),
                                              const TextSpan(text: '.'),
                                            ],
                                          ),
                                          textAlign: TextAlign.center,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  Widget _buildOrDivider(TazaColorPalette taza) {
    return Row(
      key: const Key('auth_or_divider'),
      children: [
        Expanded(child: Divider(height: 1, color: taza.border)),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Text(
            'OR',
            style: TextStyle(
              fontFamily: AppTheme.fontFamily,
              fontSize: 11.5,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.6,
              color: taza.inkMuted,
            ),
          ),
        ),
        Expanded(child: Divider(height: 1, color: taza.border)),
      ],
    );
  }

  // ===========================================================================
  // STEP 2 — Image 2 Reference (`Verify with OTP`)
  // ===========================================================================
  Widget _buildOtpStep(BuildContext context) {
    final taza = context.taza;
    final linkColor = taza.isDark ? taza.brand : taza.cocoa;
    final disabledBtnBg =
        taza.isDark ? const Color(0xFF2B231E) : const Color(0xFFEDEAE4);
    final disabledBtnFg =
        taza.isDark ? taza.inkMuted : const Color(0xFF6B5D52);

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !_busy) _returnToPhoneStep();
      },
      child: Scaffold(
        backgroundColor: taza.canvas,
        body: SafeArea(
          child: LayoutBuilder(
            builder: (context, viewportConstraints) {
              return SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
                child: Center(
                  child: ConstrainedBox(
                    constraints: BoxConstraints(
                      maxWidth: 460,
                      minHeight: (viewportConstraints.maxHeight - 32)
                          .clamp(0.0, double.infinity),
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              // Top Bar: Circular white Back Button + "Step 2 of 2"
                          Row(
                            children: [
                              Material(
                                color: taza.surface,
                                shape: const CircleBorder(),
                                child: InkWell(
                                  key: const Key('auth_otp_back_btn'),
                                  onTap: _busy ? null : _returnToPhoneStep,
                                  customBorder: const CircleBorder(),
                                  child: Container(
                                    width: 42,
                                    height: 42,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      border: Border.all(
                                        color:
                                            taza.border.withValues(alpha: 0.9),
                                      ),
                                    ),
                                    child: Icon(
                                      Icons.arrow_back_rounded,
                                      color: taza.ink,
                                      size: 20,
                                    ),
                                  ),
                                ),
                              ),
                              const Spacer(),
                              Text(
                                'Step 2 of 2',
                                style: TextStyle(
                                  fontFamily: AppTheme.fontFamily,
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w600,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ],
                          ),

                          const SizedBox(height: 24),

                          // Bold 28px Espresso Heading
                          Text(
                            'Verify with OTP',
                            style: TazaType.sectionTitle(
                              size: 28,
                              color: taza.ink,
                            ),
                          ),
                          const SizedBox(height: 8),

                          // Sent to +91 XXXXX XXXXX + underlined Edit number
                          Wrap(
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: 10,
                            runSpacing: 4,
                            children: [
                              Text(
                                'Sent to ${_formatIndianPhone(_sentPhone)}',
                                style: TazaType.eta(
                                  size: 14.5,
                                  color: taza.inkMuted,
                                  weight: FontWeight.w500,
                                ),
                              ),
                              GestureDetector(
                                key: const Key('auth_edit_number_btn'),
                                onTap: _busy ? null : _returnToPhoneStep,
                                child: Text(
                                  'Edit number',
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 14,
                                    fontWeight: FontWeight.w700,
                                    color: linkColor,
                                    decoration: TextDecoration.underline,
                                    decorationColor: linkColor,
                                  ),
                                ),
                              ),
                            ],
                          ),

                          const SizedBox(height: 26),

                          // 6 Individual Square Rounded-XL OTP Boxes (Image 2)
                          Row(
                            children: List.generate(_kOtpLength, (i) {
                              final focused = _otpFocusNodes[i].hasFocus;
                              final filled = _otpCtrls[i].text.isNotEmpty;
                              return Expanded(
                                child: Padding(
                                  padding: EdgeInsets.only(
                                    right: i < _kOtpLength - 1 ? 8 : 0,
                                  ),
                                  child: AnimatedContainer(
                                    duration:
                                        const Duration(milliseconds: 160),
                                    height: 54,
                                    decoration: BoxDecoration(
                                      color: taza.surface,
                                      borderRadius: BorderRadius.circular(14),
                                      border: Border.all(
                                        color: focused
                                            ? taza.brand
                                            : taza.border,
                                        width: focused ? 1.8 : 1.1,
                                      ),
                                    ),
                                    alignment: Alignment.center,
                                    child: Focus(
                                      onKeyEvent: (_, event) {
                                        if (event is KeyDownEvent &&
                                            event.logicalKey ==
                                                LogicalKeyboardKey.backspace &&
                                            _otpCtrls[i].text.isEmpty &&
                                            i > 0) {
                                          _otpCtrls[i - 1].clear();
                                          _otpFocusNodes[i - 1].requestFocus();
                                          setState(() {});
                                          return KeyEventResult.handled;
                                        }
                                        return KeyEventResult.ignored;
                                      },
                                      child: TextField(
                                        key: Key('auth_otp_box_$i'),
                                        controller: _otpCtrls[i],
                                        focusNode: _otpFocusNodes[i],
                                        keyboardType: TextInputType.number,
                                        textAlign: TextAlign.center,
                                        textInputAction: i == _kOtpLength - 1
                                            ? TextInputAction.done
                                            : TextInputAction.next,
                                        onChanged: (v) =>
                                            _onOtpBoxChanged(i, v),
                                        onSubmitted: (_) {
                                          if (_isOtpReady && !_busy) {
                                            _verifyOtp();
                                          }
                                        },
                                        style: TazaType.price(
                                          size: 20,
                                          color: taza.ink,
                                          weight: FontWeight.w800,
                                        ),
                                        decoration: InputDecoration(
                                          filled: false,
                                          border: InputBorder.none,
                                          enabledBorder: InputBorder.none,
                                          focusedBorder: InputBorder.none,
                                          contentPadding: EdgeInsets.zero,
                                          hintText:
                                              filled || focused ? '' : '•',
                                          hintStyle: TextStyle(
                                            fontSize: 20,
                                            color: taza.inkMuted,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              );
                            }),
                          ),

                          // Dev-only quick-fill OTP pill (strictly stripped from release builds — F-51/F-54)
                          if (kDebugMode && _devOtp != null) ...[
                            const SizedBox(height: 18),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                InkWell(
                                  key: const Key('auth_dev_otp_pill'),
                                  onTap: () => _fillOtpBoxes(
                                    _devOtp!,
                                    autoVerify: false,
                                  ),
                                  borderRadius: BorderRadius.circular(99),
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 12,
                                      vertical: 8,
                                    ),
                                    decoration: BoxDecoration(
                                      color: taza.mintBg,
                                      borderRadius: BorderRadius.circular(99),
                                      border:
                                          Border.all(color: taza.mintBorder),
                                    ),
                                    child: Text(
                                      'Dev OTP: $_devOtp · Tap to fill',
                                      style: TazaType.badge(
                                        size: 12,
                                        color: taza.mintText,
                                        weight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ],

                          const SizedBox(height: 18),

                          // Resend OTP Row (Image 2)
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  "Didn't receive the code?",
                                  style: TextStyle(
                                    fontFamily: AppTheme.fontFamily,
                                    fontSize: 13.5,
                                    color: taza.inkMuted,
                                  ),
                                ),
                              ),
                              if (_resendSeconds > 0)
                                Text(
                                  'Resend in ${_resendSeconds}s',
                                  key: const Key('auth_resend_countdown'),
                                  style: TazaType.eta(
                                    size: 13.5,
                                    color: taza.inkMuted,
                                    weight: FontWeight.w600,
                                  ),
                                )
                              else
                                GestureDetector(
                                  key: const Key('auth_resend_otp_btn'),
                                  onTap: _busy
                                      ? null
                                      : () => _sendOtp(isResend: true),
                                  child: Text(
                                    'Resend OTP',
                                    style: TextStyle(
                                      fontFamily: AppTheme.fontFamily,
                                      fontSize: 13.5,
                                      fontWeight: FontWeight.w800,
                                      color: linkColor,
                                      decoration: TextDecoration.underline,
                                      decorationColor: linkColor,
                                    ),
                                  ),
                                ),
                            ],
                          ),

                          const SizedBox(height: 22),

                          // Verify CTA Button (muted stone until 6 digits, burnt-orange when ready!)
                          AnimatedContainer(
                            duration: const Duration(milliseconds: 220),
                            width: double.infinity,
                            height: 52,
                            decoration: BoxDecoration(
                              color:
                                  _isOtpReady ? taza.brand : disabledBtnBg,
                              borderRadius: BorderRadius.circular(14),
                            ),
                            child: Material(
                              color: Colors.transparent,
                              child: InkWell(
                                key: const Key('auth_verify_otp_btn'),
                                onTap: _busy ? null : _verifyOtp,
                                borderRadius: BorderRadius.circular(14),
                                child: Center(
                                  child: _busy
                                      ? const SizedBox(
                                          width: 22,
                                          height: 22,
                                          child: CircularProgressIndicator(
                                            strokeWidth: 2.3,
                                            color: Colors.white,
                                          ),
                                        )
                                      : Text(
                                          'Verify',
                                          style: TextStyle(
                                            fontFamily: AppTheme.fontFamily,
                                            fontSize: 15.5,
                                            fontWeight: FontWeight.w700,
                                            color: _isOtpReady
                                                ? Colors.white
                                                : disabledBtnFg,
                                          ),
                                        ),
                                ),
                              ),
                            ),
                          ),
                            ],
                          ),

                          Padding(
                            padding: const EdgeInsets.only(top: 24),
                            child: Center(
                              child: Text(
                                'Secured with instant SMS verification.',
                                style: TextStyle(
                                  fontFamily: AppTheme.fontFamily,
                                  fontSize: 12.5,
                                  color: taza.inkMuted,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        ),
      );
    }
  }

class _ValuePill extends StatelessWidget {
  const _ValuePill({
    required this.icon,
    required this.iconColor,
    required this.label,
  });

  final IconData icon;
  final Color iconColor;
  final String label;

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: taza.surface,
        borderRadius: BorderRadius.circular(99),
        border: Border.all(color: taza.border.withValues(alpha: 0.7)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: taza.isDark ? 0.22 : 0.04),
            blurRadius: 8,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 15, color: iconColor),
          const SizedBox(width: 6),
          Text(
            label,
            style: TextStyle(
              fontFamily: AppTheme.fontFamily,
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              color: taza.ink,
            ),
          ),
        ],
      ),
    );
  }
}

/// Editorial kraft grocery bag + fresh mango, milk bottle & artisan bread loaf
/// custom illustration matching Reference Image 1 cleanly at any resolution.
class _EditorialBagHeroPainter extends CustomPainter {
  const _EditorialBagHeroPainter({required this.isDark});

  final bool isDark;

  @override
  void paint(Canvas canvas, Size size) {
    final cx = size.width / 2;
    final bottomY = size.height * 0.86;

    // Soft warm ground shadow
    canvas.drawOval(
      Rect.fromCenter(
        center: Offset(cx, bottomY + 3),
        width: size.width * 0.62,
        height: 14,
      ),
      Paint()
        ..color = (isDark ? Colors.black : const Color(0xFF8C6650))
            .withValues(alpha: isDark ? 0.35 : 0.16),
    );

    // 1. Fresh Mango & Green Leaves peeking out top-left
    canvas.drawOval(
      Rect.fromCenter(
        center: Offset(cx - 28, bottomY - 76),
        width: 26,
        height: 36,
      ),
      Paint()..color = const Color(0xFFE69F34),
    );
    canvas.drawOval(
      Rect.fromCenter(
        center: Offset(cx - 18, bottomY - 82),
        width: 22,
        height: 32,
      ),
      Paint()..color = const Color(0xFFD96D36),
    );
    final leafPaint = Paint()..color = const Color(0xFF4B8B57);
    final leafPath = Path()
      ..moveTo(cx - 38, bottomY - 82)
      ..quadraticBezierTo(cx - 52, bottomY - 96, cx - 32, bottomY - 98)
      ..quadraticBezierTo(cx - 28, bottomY - 88, cx - 38, bottomY - 82);
    canvas.drawPath(leafPath, leafPaint);

    // 2. Glass Milk Bottle peeking out center
    final bottleRect = RRect.fromRectAndRadius(
      Rect.fromLTWH(cx - 11, bottomY - 104, 24, 52),
      const Radius.circular(8),
    );
    canvas.drawRRect(bottleRect, Paint()..color = const Color(0xFFFDFBF7));
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(cx - 7, bottomY - 116, 16, 14),
        const Radius.circular(4),
      ),
      Paint()..color = const Color(0xFFF5EFE6),
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(cx - 8, bottomY - 119, 18, 5),
        const Radius.circular(2.5),
      ),
      Paint()..color = const Color(0xFFD6B99B),
    );
    canvas.drawRect(
      Rect.fromLTWH(cx - 9, bottomY - 86, 20, 12),
      Paint()..color = const Color(0xFFEAE3D8),
    );

    // 3. Artisan Sourdough Loaf peeking out top-right
    canvas.drawOval(
      Rect.fromCenter(
        center: Offset(cx + 26, bottomY - 78),
        width: 40,
        height: 36,
      ),
      Paint()..color = const Color(0xFFC58246),
    );
    final scorePaint = Paint()
      ..color = const Color(0xFFF3DEC6)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.0
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(
      Offset(cx + 18, bottomY - 88),
      Offset(cx + 24, bottomY - 78),
      scorePaint,
    );
    canvas.drawLine(
      Offset(cx + 28, bottomY - 86),
      Offset(cx + 34, bottomY - 76),
      scorePaint,
    );

    // 4. Terracotta Kraft Paper Grocery Bag
    final bagRect = RRect.fromRectAndRadius(
      Rect.fromLTWH(cx - 46, bottomY - 68, 92, 68),
      const Radius.circular(8),
    );
    canvas.drawRRect(
      bagRect,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0xFFD9875F), Color(0xFFC56E47)],
        ).createShader(bagRect.outerRect),
    );

    // Kraft Bag Front Fold & Soft Handle
    final handlePaint = Paint()
      ..color = const Color(0xFFE7C7A8)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 5.0
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas.drawPath(
      Path()
        ..moveTo(cx - 15, bottomY - 68)
        ..lineTo(cx - 15, bottomY - 50)
        ..lineTo(cx + 15, bottomY - 50)
        ..lineTo(cx + 15, bottomY - 68),
      handlePaint,
    );
  }

  @override
  bool shouldRepaint(covariant _EditorialBagHeroPainter oldDelegate) =>
      oldDelegate.isDark != isDark;
}

/// Crisp Bottom Sheet supporting Email/Password Sign In & Account Registration.
class _EmailAuthSheet extends StatefulWidget {
  const _EmailAuthSheet({required this.initialRegisterMode});

  final bool initialRegisterMode;

  @override
  State<_EmailAuthSheet> createState() => _EmailAuthSheetState();
}

class _EmailAuthSheetState extends State<_EmailAuthSheet> {
  late bool _registerMode;
  bool _busy = false;
  bool _obscure = true;

  final _nameCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _registerMode = widget.initialRegisterMode;
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _emailCtrl.dispose();
    _phoneCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final state = AppStateScope.of(context);
    final email = _emailCtrl.text.trim();
    final pass = _passwordCtrl.text;

    if (_registerMode) {
      final name = _nameCtrl.text.trim();
      final phone = cleanPhoneDigits(_phoneCtrl.text);
      if (name.length < 2) {
        UserToast.warning('Please enter your full name.');
        return;
      }
      if (!email.contains('@') || pass.length < 8) {
        UserToast.warning(
          'Enter a valid email and password (min 8 characters).',
        );
        return;
      }
      setState(() => _busy = true);
      try {
        final result = await state.api.registerShopper(
          name: name,
          email: email,
          password: pass,
          phone: phone.length >= 10 ? phone : null,
        );
        await state.setAuthSession(result);
        if (!mounted) return;
        UserToast.success('Account created! Welcome, ${result.shopper.name}');
        Navigator.of(context).pop(true);
      } catch (e) {
        UserToast.error(e.toString());
      } finally {
        if (mounted) setState(() => _busy = false);
      }
      return;
    }

    if (!email.contains('@') || pass.length < 6) {
      UserToast.warning(
        'Enter a valid email and password (min 6 characters).',
      );
      return;
    }
    setState(() => _busy = true);
    try {
      final result = await state.api.loginShopper(email: email, password: pass);
      await state.setAuthSession(result);
      if (!mounted) return;
      UserToast.success('Signed in as ${result.shopper.name}');
      Navigator.of(context).pop(true);
    } catch (e) {
      UserToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final taza = context.taza;
    return Material(
      color: taza.surface,
      borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      clipBehavior: Clip.antiAlias,
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          20,
          12,
          20,
          MediaQuery.of(context).viewInsets.bottom + 24,
        ),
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
            Row(
              children: [
                Expanded(
                  child: Text(
                    _registerMode ? 'Create Account' : 'Sign in with Email',
                    style: TazaType.sectionTitle(size: 19, color: taza.ink),
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.of(context).pop(false),
                  icon: Icon(Icons.close_rounded, color: taza.inkMuted),
                ),
              ],
            ),
            const SizedBox(height: 10),
            if (_registerMode) ...[
              TextField(
                key: const Key('auth_register_name_field'),
                controller: _nameCtrl,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(
                  labelText: 'Full Name',
                  prefixIcon: Icon(Icons.person_outline_rounded),
                ),
              ),
              const SizedBox(height: 12),
            ],
            TextField(
              key: const Key('auth_email_field'),
              controller: _emailCtrl,
              keyboardType: TextInputType.emailAddress,
              decoration: const InputDecoration(
                labelText: 'Email Address',
                prefixIcon: Icon(Icons.email_outlined),
                hintText: 'you@example.com',
              ),
            ),
            if (_registerMode) ...[
              const SizedBox(height: 12),
              TextField(
                controller: _phoneCtrl,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(
                  labelText: 'Mobile Number (optional)',
                  prefixText: '+91 ',
                  prefixIcon: Icon(Icons.phone_android_rounded),
                ),
              ),
            ],
            const SizedBox(height: 12),
            TextField(
              key: const Key('auth_password_field'),
              controller: _passwordCtrl,
              obscureText: _obscure,
              decoration: InputDecoration(
                labelText: _registerMode ? 'Create Password' : 'Password',
                prefixIcon: const Icon(Icons.lock_outline_rounded),
                suffixIcon: IconButton(
                  onPressed: () => setState(() => _obscure = !_obscure),
                  icon: Icon(
                    _obscure
                        ? Icons.visibility_outlined
                        : Icons.visibility_off_outlined,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 18),
            SizedBox(
              width: double.infinity,
              height: 52,
              child: FilledButton(
                key: const Key('auth_email_login_btn'),
                onPressed: _busy ? null : _submit,
                child: _busy
                    ? const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.3,
                          color: Colors.white,
                        ),
                      )
                    : Text(
                        _registerMode ? 'Create Account' : 'Sign In with Email',
                      ),
              ),
            ),
            const SizedBox(height: 10),
            Center(
              child: TextButton(
                onPressed: _busy
                    ? null
                    : () => setState(() => _registerMode = !_registerMode),
                child: Text(
                  _registerMode
                      ? 'Already have an account? Sign in'
                      : 'New here? Create an account',
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
