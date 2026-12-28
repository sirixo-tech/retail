import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../state/driver_state.dart';
import '../../widgets/driver_badges.dart';
import '../../widgets/driver_toast.dart';

/// Strict 2-Method Delivery Partner Sign-In Screen.
/// Obeys `GET /api/v1/public/portals/auth-config` (`portal_auth.driver.{mobile_otp, email_password}`).
/// ZERO self-registration links, ZERO Google Sign-In buttons.
class DriverLoginScreen extends StatefulWidget {
  const DriverLoginScreen({super.key, required this.state});

  final DriverState state;

  /// Normalizes Indian mobile numbers cleanly by stripping repeated `+91` / `91`
  /// prefixes, leading trunk `0`, spaces, and punctuation, returning at most 10 digits.
  static String normalizeIndianMobile(String raw) {
    var digits = raw.replaceAll(RegExp(r'\D'), '');
    while (digits.length > 10 && digits.startsWith('91')) {
      digits = digits.substring(2);
    }
    while (digits.length > 10 && digits.startsWith('0')) {
      digits = digits.substring(1);
    }
    if (digits.length > 10) {
      digits = digits.substring(digits.length - 10);
    }
    return digits;
  }

  @override
  State<DriverLoginScreen> createState() => _DriverLoginScreenState();
}

class _IndianMobileInputFormatter extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final normalized = DriverLoginScreen.normalizeIndianMobile(newValue.text);
    return TextEditingValue(
      text: normalized,
      selection: TextSelection.collapsed(offset: normalized.length),
    );
  }
}

enum _LoginTab { mobileOtp, emailPassword }

class _DriverLoginScreenState extends State<DriverLoginScreen> {
  static const int _resendCooldownSeconds = 30;

  _LoginTab _selectedTab = _LoginTab.mobileOtp;

  // Mobile OTP fields
  final TextEditingController _phoneCtrl = TextEditingController();
  final TextEditingController _otpCtrl = TextEditingController();
  bool _otpRequested = false;
  OtpRequestResult? _otpResult;
  int _resendSecondsRemaining = 0;
  Timer? _resendTimer;

  // Email + Password fields
  final TextEditingController _emailCtrl = TextEditingController();
  final TextEditingController _passwordCtrl = TextEditingController();
  bool _obscurePassword = true;

  @override
  void initState() {
    super.initState();
    _syncTabWithPolicy();
  }

  @override
  void dispose() {
    _resendTimer?.cancel();
    _phoneCtrl.dispose();
    _otpCtrl.dispose();
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  void _startResendCooldown() {
    _resendTimer?.cancel();
    setState(() => _resendSecondsRemaining = _resendCooldownSeconds);
    _resendTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_resendSecondsRemaining <= 1) {
        timer.cancel();
        setState(() => _resendSecondsRemaining = 0);
      } else {
        setState(() => _resendSecondsRemaining -= 1);
      }
    });
  }

  void _resetOtpFlow() {
    _resendTimer?.cancel();
    _resendTimer = null;
    setState(() {
      _otpRequested = false;
      _otpResult = null;
      _resendSecondsRemaining = 0;
      _otpCtrl.clear();
    });
  }

  void _syncTabWithPolicy() {
    final cfg = widget.state.portalAuthConfig;
    if (!cfg.mobileOtp && cfg.emailPassword) {
      _selectedTab = _LoginTab.emailPassword;
    } else if (cfg.mobileOtp && !cfg.emailPassword) {
      _selectedTab = _LoginTab.mobileOtp;
    }
  }

  Future<void> _handleRequestOtp() async {
    final phone = DriverLoginScreen.normalizeIndianMobile(_phoneCtrl.text);
    if (_phoneCtrl.text != phone) {
      _phoneCtrl.value = TextEditingValue(
        text: phone,
        selection: TextSelection.collapsed(offset: phone.length),
      );
    }
    if (phone.length != 10) {
      DriverToast.warning('Enter a valid 10-digit registered mobile number');
      return;
    }
    final res = await widget.state.requestOtp(mobile: phone);
    if (!mounted) return;
    if (res != null) {
      setState(() {
        _otpRequested = true;
        _otpResult = res;
        _otpCtrl.clear();
      });
      _startResendCooldown();
    }
  }

  Future<void> _handleVerifyOtp() async {
    if (widget.state.isBusy) return;
    final phone = DriverLoginScreen.normalizeIndianMobile(_phoneCtrl.text);
    final otp = _otpCtrl.text.replaceAll(RegExp(r'\D'), '');
    if (phone.length != 10) {
      DriverToast.warning('Enter a valid 10-digit registered mobile number');
      return;
    }
    if (otp.length != 6) {
      DriverToast.warning('Enter the 6-digit verification code');
      return;
    }
    await widget.state.verifyOtp(mobile: phone, otp: otp);
  }

  void _handleDevFillOtp() {
    final raw = _otpResult?.devOtp ?? '';
    final digits = raw.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return;
    final code = digits.length > 6 ? digits.substring(0, 6) : digits;
    _otpCtrl.value = TextEditingValue(
      text: code,
      selection: TextSelection.collapsed(offset: code.length),
    );
  }

  Future<void> _handleEmailLogin() async {
    final email = _emailCtrl.text.trim();
    final password = _passwordCtrl.text;
    if (email.isEmpty || !email.contains('@') || password.isEmpty) {
      DriverToast.warning('Enter your registered staff email and password');
      return;
    }
    await widget.state.loginEmailPassword(email: email, password: password);
  }

  Future<void> _openServerConfigSheet() async {
    if (!widget.state.canSwitchServer) return;
    final updated = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _LoginServerConfigSheet(state: widget.state),
    );
    if (updated == true && mounted) {
      setState(_syncTabWithPolicy);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);

    return AnimatedBuilder(
      animation: widget.state,
      builder: (context, _) {
        final cfg = widget.state.portalAuthConfig;

        // Auto-select the only enabled tab if admin disabled the active one.
        final activeTab = switch (true) {
          _ when cfg.bothEnabled => _selectedTab,
          _ when cfg.mobileOtp => _LoginTab.mobileOtp,
          _ => _LoginTab.emailPassword,
        };

        return Scaffold(
      backgroundColor: p.canvas,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // Top server connection bar
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Flexible(
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 5,
                          ),
                          decoration: BoxDecoration(
                            color: p.brandSoft,
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(
                              color: DriverColors.brand.withValues(alpha: 0.25),
                            ),
                          ),
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                Icons.delivery_dining_rounded,
                                size: 15,
                                color: DriverColors.brand,
                              ),
                              SizedBox(width: 6),
                              Flexible(
                                child: Text(
                                  'SELFX DRIVER',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontFamily: DriverType.fontFamily,
                                    fontSize: 11,
                                    fontWeight: FontWeight.w800,
                                    letterSpacing: 0.6,
                                    color: DriverColors.brand,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      if (widget.state.canSwitchServer) ...[
                        const SizedBox(width: 8),
                        Flexible(
                          child: InkWell(
                            key: const Key('server_config_chip'),
                            onTap: _openServerConfigSheet,
                            borderRadius: BorderRadius.circular(999),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 6,
                              ),
                              decoration: BoxDecoration(
                                color: p.surface,
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(color: p.border),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.tune_rounded,
                                      size: 14, color: p.muted),
                                  const SizedBox(width: 5),
                                  Flexible(
                                    child: Text(
                                      widget.state.storeSlug.isNotEmpty
                                          ? widget.state.storeSlug
                                          : 'Server',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontFamily: DriverType.fontFamily,
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                        color: p.ink,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 24),

                  // Modern Compact Theme-Aware Brand Hero Card
                  Container(
                    key: const Key('driver_login_hero_card'),
                    padding: const EdgeInsets.all(18),
                    decoration: BoxDecoration(
                      color: p.surfaceSoft,
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: p.border),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 48,
                          height: 48,
                          decoration: BoxDecoration(
                            color: DriverColors.brand,
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: const Icon(
                            Icons.two_wheeler_rounded,
                            color: Colors.white,
                            size: 26,
                          ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Ready to Roll',
                                style: Theme.of(context).textTheme.titleLarge,
                              ),
                              const SizedBox(height: 3),
                              Text(
                                'Sign in with your store-provisioned delivery credentials.',
                                style: Theme.of(context).textTheme.bodyMedium,
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 20),

                  // Main Sign-In Card
                  Container(
                    padding: const EdgeInsets.all(20),
                    decoration: BoxDecoration(
                      color: p.surface,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: p.border),
                    ),
                    child: widget.state.loadingAuthConfig
                        ? const Padding(
                            padding: EdgeInsets.symmetric(vertical: 32),
                            child: Center(
                              child: CircularProgressIndicator(
                                color: DriverColors.brand,
                              ),
                            ),
                          )
                        : !cfg.anyEnabled
                            ? _DisabledAuthNotice(palette: p)
                            : Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  if (cfg.bothEnabled) ...[
                                    Container(
                                      padding: const EdgeInsets.all(4),
                                      decoration: BoxDecoration(
                                        color: p.surfaceSoft,
                                        borderRadius: BorderRadius.circular(12),
                                        border: Border.all(color: p.border),
                                      ),
                                      child: Row(
                                        children: [
                                          Expanded(
                                            child: _MethodSegmentButton(
                                              key: const Key('tab_mobile_otp'),
                                              label: 'Mobile + OTP',
                                              icon: Icons.sms_rounded,
                                              selected: activeTab ==
                                                  _LoginTab.mobileOtp,
                                              onTap: () => setState(() {
                                                _selectedTab =
                                                    _LoginTab.mobileOtp;
                                              }),
                                            ),
                                          ),
                                          const SizedBox(width: 4),
                                          Expanded(
                                            child: _MethodSegmentButton(
                                              key: const Key(
                                                'tab_email_password',
                                              ),
                                              label: 'Email & Password',
                                              icon: Icons.lock_rounded,
                                              selected: activeTab ==
                                                  _LoginTab.emailPassword,
                                              onTap: () => setState(() {
                                                _selectedTab =
                                                    _LoginTab.emailPassword;
                                              }),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    const SizedBox(height: 20),
                                  ],

                                  if (activeTab == _LoginTab.mobileOtp)
                                    _buildMobileOtpForm(p)
                                  else
                                    _buildEmailPasswordForm(p),
                                ],
                              ),
                  ),

                  const SizedBox(height: 16),
                  Text(
                    'Delivery partner accounts are created exclusively by your Store Manager in Team → Delivery Drivers.',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
      },
    );
  }

  Widget _buildMobileOtpForm(DriverPalette p) {
    final busy = widget.state.isBusy;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'Driver Mobile Number',
          style: Theme.of(context).textTheme.titleSmall,
        ),
        const SizedBox(height: 8),
        TextField(
          key: const Key('driver_mobile_input'),
          controller: _phoneCtrl,
          enabled: !busy && !_otpRequested,
          keyboardType: TextInputType.phone,
          autofillHints: const [AutofillHints.telephoneNumberNational],
          style: DriverType.tabular(
            fontSize: 15.5,
            fontWeight: FontWeight.w600,
            color: _otpRequested ? p.muted : p.ink,
          ),
          inputFormatters: [
            _IndianMobileInputFormatter(),
          ],
          decoration: InputDecoration(
            hintText: '10-digit mobile number',
            prefixIcon: const Icon(Icons.phone_android_rounded, size: 19),
            prefixText: '+91 ',
            suffixIcon: _otpRequested
                ? Icon(Icons.lock_outline_rounded, size: 17, color: p.subtle)
                : null,
          ),
        ),
        const SizedBox(height: 14),
        if (!_otpRequested)
          FilledButton.icon(
            key: const Key('send_otp_btn'),
            onPressed: busy ? null : _handleRequestOtp,
            icon: busy
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Icon(Icons.send_rounded, size: 18),
            label: const Text('Send 6-Digit OTP'),
          )
        else ...[
          if (kDebugMode &&
              _otpResult?.devOtp != null &&
              _otpResult!.devOtp!.isNotEmpty)
            Container(
              key: const Key('dev_otp_banner'),
              margin: const EdgeInsets.only(bottom: 14),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: p.amberBg,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: DriverColors.amberBorder),
              ),
              child: Row(
                children: [
                  Icon(Icons.developer_mode_rounded, size: 18, color: p.amberInk),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Dev Mode OTP: ${_otpResult!.devOtp}',
                      style: DriverType.tabular(
                        fontSize: 13,
                        fontWeight: FontWeight.w800,
                        color: p.amberInk,
                      ),
                    ),
                  ),
                  TextButton(
                    key: const Key('autofill_dev_otp_btn'),
                    onPressed: busy ? null : _handleDevFillOtp,
                    child: const Text('Fill'),
                  ),
                ],
              ),
            ),
          Text(
            'Enter 6-Digit Verification Code',
            style: Theme.of(context).textTheme.titleSmall,
          ),
          const SizedBox(height: 10),
          SixDigitOtpField(
            controller: _otpCtrl,
            inputKey: const Key('driver_otp_input'),
            enabled: !busy,
            autofocus: true,
            onCompleted: (_) => _handleVerifyOtp(),
          ),
          const SizedBox(height: 16),
          FilledButton.icon(
            key: const Key('verify_otp_btn'),
            onPressed: busy ? null : _handleVerifyOtp,
            icon: busy
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Icon(Icons.verified_user_rounded, size: 18),
            label: const Text('Verify & Sign In'),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton(
                    key: const Key('change_number_btn'),
                    onPressed: busy ? null : _resetOtpFlow,
                    style: TextButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                    child: const Text(
                      'Change Number',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Flexible(
                child: Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(
                    key: const Key('resend_otp_btn'),
                    onPressed: (busy || _resendSecondsRemaining > 0)
                        ? null
                        : _handleRequestOtp,
                    style: TextButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                    child: Text(
                      _resendSecondsRemaining > 0
                          ? 'Resend (${_resendSecondsRemaining}s)'
                          : 'Resend OTP',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }

  Widget _buildEmailPasswordForm(DriverPalette p) {
    final busy = widget.state.isBusy;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Staff Email', style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: 8),
        TextField(
          key: const Key('driver_email_input'),
          controller: _emailCtrl,
          enabled: !busy,
          keyboardType: TextInputType.emailAddress,
          autocorrect: false,
          decoration: const InputDecoration(
            hintText: 'rider@yourstore.com',
            prefixIcon: Icon(Icons.alternate_email_rounded, size: 19),
          ),
        ),
        const SizedBox(height: 14),
        Text('Password / PIN', style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: 8),
        TextField(
          key: const Key('driver_password_input'),
          controller: _passwordCtrl,
          enabled: !busy,
          obscureText: _obscurePassword,
          onSubmitted: (_) => _handleEmailLogin(),
          decoration: InputDecoration(
            hintText: 'Enter password',
            prefixIcon: const Icon(Icons.lock_outline_rounded, size: 19),
            suffixIcon: IconButton(
              onPressed: () => setState(() => _obscurePassword = !_obscurePassword),
              icon: Icon(
                _obscurePassword
                    ? Icons.visibility_outlined
                    : Icons.visibility_off_outlined,
                size: 19,
              ),
            ),
          ),
        ),
        const SizedBox(height: 18),
        FilledButton.icon(
          key: const Key('email_login_btn'),
          onPressed: busy ? null : _handleEmailLogin,
          icon: busy
              ? const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white,
                  ),
                )
              : const Icon(Icons.login_rounded, size: 18),
          label: const Text('Sign In to Dispatch'),
        ),
      ],
    );
  }
}

class _MethodSegmentButton extends StatelessWidget {
  const _MethodSegmentButton({
    super.key,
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
    final p = DriverPalette.of(context);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
        decoration: BoxDecoration(
          color: selected ? p.brandSoft : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(
            color: selected
                ? DriverColors.brand.withValues(alpha: 0.45)
                : Colors.transparent,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              icon,
              size: 16,
              color: selected ? DriverColors.brand : p.muted,
            ),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontFamily: DriverType.fontFamily,
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  color: selected ? DriverColors.brand : p.muted,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DisabledAuthNotice extends StatelessWidget {
  const _DisabledAuthNotice({required this.palette});

  final DriverPalette palette;

  @override
  Widget build(BuildContext context) {
    return Container(
      key: const Key('driver_auth_disabled_notice'),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: palette.amberBg,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: DriverColors.amberBorder),
      ),
      child: Column(
        children: [
          Icon(Icons.lock_person_rounded, size: 34, color: palette.amberInk),
          const SizedBox(height: 10),
          Text(
            'Driver Login Temporarily Disabled',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontFamily: DriverType.fontFamily,
              fontSize: 15,
              fontWeight: FontWeight.w800,
              color: palette.amberInk,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            'Both Mobile OTP and Email & Password sign-in are turned off by your Store Administrator in Settings → Portal Auth.',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontFamily: DriverType.fontFamily,
              fontSize: 13,
              color: palette.amberInk,
            ),
          ),
        ],
      ),
    );
  }
}

/// Stateful login server configuration sheet with proper controller disposal (F-53)
/// and release-safe HTTPS enforcement (F-07).
class _LoginServerConfigSheet extends StatefulWidget {
  const _LoginServerConfigSheet({required this.state});

  final DriverState state;

  @override
  State<_LoginServerConfigSheet> createState() =>
      _LoginServerConfigSheetState();
}

class _LoginServerConfigSheetState extends State<_LoginServerConfigSheet> {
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
      Navigator.of(context).pop(true);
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
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: p.border,
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
            ),
            const SizedBox(height: 16),
            Text(
              'Store Server Connection',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 4),
            Text(
              'Configure your SelfX API URL and optional store slug to load portal login methods.',
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 16),
            TextField(
              key: const Key('server_url_input'),
              controller: _urlCtrl,
              enabled: !_saving,
              keyboardType: TextInputType.url,
              decoration: const InputDecoration(
                labelText: 'API Server URL',
                hintText: 'https://api.yourstore.com',
                prefixIcon: Icon(Icons.dns_rounded, size: 18),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const Key('store_slug_input'),
              controller: _slugCtrl,
              enabled: !_saving,
              decoration: const InputDecoration(
                labelText: 'Store Slug (Optional)',
                hintText: 'e.g. taza-fresh',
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
            FilledButton.icon(
              key: const Key('save_server_config_btn'),
              onPressed: _saving ? null : _submit,
              icon: const Icon(Icons.check_rounded, size: 18),
              label: Text(
                _saving ? 'Saving...' : 'Save & Reload Auth Policy',
              ),
            ),
          ],
        ),
      ),
    );
  }
}
