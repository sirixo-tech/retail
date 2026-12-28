import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/error_humanizer.dart';
import '../../core/formatters.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/taza_animations.dart';
import 'email_sign_in_screen.dart';

/// Dedicated Full-Screen Create Account screen (pushed via [TazaPageRoute]).
/// Clean pure-white surface, live field validation, password strength cue,
/// keyboard action flow, and calm error banners.
class CreateAccountScreen extends StatefulWidget {
  const CreateAccountScreen({
    super.key,
    this.initialEmail,
  });

  final String? initialEmail;

  @override
  State<CreateAccountScreen> createState() => _CreateAccountScreenState();
}

class _CreateAccountScreenState extends State<CreateAccountScreen> {
  final _nameCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();

  final _nameFocus = FocusNode();
  final _emailFocus = FocusNode();
  final _phoneFocus = FocusNode();
  final _passwordFocus = FocusNode();

  bool _obscure = true;
  bool _busy = false;
  String? _errorBanner;
  bool _submittedOnce = false;

  @override
  void initState() {
    super.initState();
    if (widget.initialEmail != null && widget.initialEmail!.trim().isNotEmpty) {
      _emailCtrl.text = widget.initialEmail!.trim();
    }
    for (final c in [_nameCtrl, _emailCtrl, _phoneCtrl, _passwordCtrl]) {
      c.addListener(_onChanged);
    }
  }

  void _onChanged() {
    if (mounted) {
      setState(() {
        if (_errorBanner != null) _errorBanner = null;
      });
    }
  }

  @override
  void dispose() {
    for (final c in [_nameCtrl, _emailCtrl, _phoneCtrl, _passwordCtrl]) {
      c.removeListener(_onChanged);
      c.dispose();
    }
    _nameFocus.dispose();
    _emailFocus.dispose();
    _phoneFocus.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  String? get _nameError {
    if (!_submittedOnce) return null;
    if (_nameCtrl.text.trim().length < 2) {
      return 'Please enter your full name.';
    }
    return null;
  }

  String? get _emailError {
    if (!_submittedOnce) return null;
    final v = _emailCtrl.text.trim();
    if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(v)) {
      return 'Enter a valid email address.';
    }
    return null;
  }

  String? get _passwordError {
    if (!_submittedOnce) return null;
    if (_passwordCtrl.text.length < 8) {
      return 'Use at least 8 characters for your password.';
    }
    return null;
  }

  bool get _isReady {
    return _nameCtrl.text.trim().length >= 2 &&
        _emailCtrl.text.trim().contains('@') &&
        _passwordCtrl.text.length >= 8 &&
        !_busy;
  }

  Future<void> _submit() async {
    setState(() {
      _submittedOnce = true;
      _errorBanner = null;
    });

    final name = _nameCtrl.text.trim();
    final email = _emailCtrl.text.trim();
    final phone = cleanPhoneDigits(_phoneCtrl.text);
    final password = _passwordCtrl.text;

    if (name.length < 2) {
      setState(() => _errorBanner = 'Please enter your full name.');
      _nameFocus.requestFocus();
      return;
    }
    if (!email.contains('@') || password.length < 8) {
      setState(() {
        _errorBanner = 'Enter a valid email and password (min 8 characters).';
      });
      return;
    }

    setState(() => _busy = true);
    try {
      final state = AppStateScope.of(context);
      final result = await state.api.registerShopper(
        name: name,
        email: email,
        password: password,
        phone: phone.length >= 10 ? phone : null,
      );
      await state.setAuthSession(result);
      if (!mounted) return;
      UserToast.success('Account created! Welcome, ${result.shopper.name}');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      final clean = UserErrorHumanizer.humanize(
        e,
        fallback: 'Unable to create your account right now. Please try again.',
      );
      setState(() => _errorBanner = clean);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _switchToSignIn() async {
    final signedIn = await Navigator.of(context).pushReplacement<bool, bool>(
      TazaPageRoute<bool>(
        builder: (_) => EmailSignInScreen(
          initialEmail: _emailCtrl.text.trim(),
        ),
      ),
    );
    if (signedIn == true && mounted && Navigator.of(context).canPop()) {
      Navigator.of(context).pop(true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final storeName = state.activeStore?.name.trim().isNotEmpty == true
        ? state.activeStore!.name.trim()
        : (state.publicBrand?.brandName ?? 'SelfX Shop');
    final passLen = _passwordCtrl.text.length;

    return Scaffold(
      key: const Key('create_account_screen'),
      backgroundColor: taza.canvas,
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(22, 12, 22, 28),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Material(
                        color: taza.highlightTile,
                        shape: CircleBorder(
                          side: BorderSide(color: taza.border),
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          key: const Key('create_account_back_btn'),
                          onTap: _busy ? null : () => Navigator.of(context).pop(false),
                          customBorder: const CircleBorder(),
                          child: SizedBox(
                            width: 42,
                            height: 42,
                            child: Icon(
                              Icons.arrow_back_rounded,
                              color: taza.ink,
                              size: 20,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          storeName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TazaType.sectionTitle(
                            size: 16,
                            color: taza.inkMuted,
                          ),
                        ),
                      ),
                    ],
                  ),

                  const SizedBox(height: 24),

                  Container(
                    width: 54,
                    height: 54,
                    decoration: BoxDecoration(
                      color: taza.highlightTile,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: taza.border),
                    ),
                    child: Icon(
                      Icons.person_add_alt_1_rounded,
                      size: 26,
                      color: taza.brand,
                    ),
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'Create your account',
                    style: TazaType.sectionTitle(size: 27, color: taza.ink),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Save addresses, earn loyalty rewards, and track deliveries in real time.',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 14,
                      height: 1.45,
                      color: taza.inkMuted,
                    ),
                  ),

                  const SizedBox(height: 22),

                  if (_errorBanner != null) ...[
                    Container(
                      key: const Key('create_account_error_banner'),
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 12,
                      ),
                      decoration: BoxDecoration(
                        color: taza.isDark
                            ? const Color(0xFF331819)
                            : TazaColors.dealRedSoft,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(
                          color: taza.dealRed.withValues(alpha: 0.38),
                        ),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(
                            Icons.error_outline_rounded,
                            color: taza.dealRed,
                            size: 18,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              _errorBanner!,
                              style: TextStyle(
                                fontFamily: AppTheme.fontFamily,
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: taza.isDark
                                    ? const Color(0xFFFCA5A5)
                                    : taza.dealRed,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 16),
                  ],

                  // Full Name
                  Text(
                    'Full name',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  const SizedBox(height: 7),
                  TextField(
                    key: const Key('auth_register_name_field'),
                    controller: _nameCtrl,
                    focusNode: _nameFocus,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.name],
                    onSubmitted: (_) => _emailFocus.requestFocus(),
                    decoration: InputDecoration(
                      hintText: 'Priya Sharma',
                      prefixIcon: const Icon(Icons.person_outline_rounded),
                      errorText: _nameError,
                      fillColor: taza.highlightTile,
                    ),
                  ),

                  const SizedBox(height: 14),

                  // Email
                  Text(
                    'Email address',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  const SizedBox(height: 7),
                  TextField(
                    key: const Key('auth_email_field'),
                    controller: _emailCtrl,
                    focusNode: _emailFocus,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.email],
                    onSubmitted: (_) => _phoneFocus.requestFocus(),
                    decoration: InputDecoration(
                      hintText: 'you@example.com',
                      prefixIcon: const Icon(Icons.email_outlined),
                      errorText: _emailError,
                      fillColor: taza.highlightTile,
                    ),
                  ),

                  const SizedBox(height: 14),

                  // Optional Mobile
                  Text(
                    'Mobile number (optional)',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  const SizedBox(height: 7),
                  TextField(
                    key: const Key('auth_register_phone_field'),
                    controller: _phoneCtrl,
                    focusNode: _phoneFocus,
                    keyboardType: TextInputType.phone,
                    textInputAction: TextInputAction.next,
                    inputFormatters: [
                      FilteringTextInputFormatter.digitsOnly,
                      LengthLimitingTextInputFormatter(10),
                    ],
                    onSubmitted: (_) => _passwordFocus.requestFocus(),
                    decoration: InputDecoration(
                      hintText: '10-digit mobile number',
                      prefixText: '+91 ',
                      prefixIcon: const Icon(Icons.phone_android_rounded),
                      fillColor: taza.highlightTile,
                    ),
                  ),

                  const SizedBox(height: 14),

                  // Password
                  Text(
                    'Create password',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  const SizedBox(height: 7),
                  TextField(
                    key: const Key('auth_password_field'),
                    controller: _passwordCtrl,
                    focusNode: _passwordFocus,
                    obscureText: _obscure,
                    textInputAction: TextInputAction.done,
                    autofillHints: const [AutofillHints.newPassword],
                    onSubmitted: (_) {
                      if (!_busy) _submit();
                    },
                    decoration: InputDecoration(
                      hintText: 'At least 8 characters',
                      prefixIcon: const Icon(Icons.lock_outline_rounded),
                      errorText: _passwordError,
                      fillColor: taza.highlightTile,
                      suffixIcon: IconButton(
                        onPressed: () => setState(() => _obscure = !_obscure),
                        icon: Icon(
                          _obscure
                              ? Icons.visibility_outlined
                              : Icons.visibility_off_outlined,
                          color: taza.inkMuted,
                        ),
                      ),
                    ),
                  ),

                  if (passLen > 0) ...[
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Icon(
                          passLen >= 8
                              ? Icons.check_circle_rounded
                              : Icons.info_outline_rounded,
                          size: 14,
                          color: passLen >= 8
                              ? TazaColors.emeraldCart
                              : taza.inkMuted,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          passLen >= 8
                              ? 'Strong password length'
                              : '${8 - passLen} more characters needed',
                          style: TextStyle(
                            fontFamily: AppTheme.fontFamily,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: passLen >= 8
                                ? TazaColors.emeraldCart
                                : taza.inkMuted,
                          ),
                        ),
                      ],
                    ),
                  ],

                  const SizedBox(height: 22),

                  SizedBox(
                    width: double.infinity,
                    height: 52,
                    child: FilledButton(
                      key: const Key('auth_email_login_btn'),
                      onPressed: _busy ? null : _submit,
                      style: FilledButton.styleFrom(
                        backgroundColor: _isReady
                            ? taza.brand
                            : (taza.isDark
                                ? taza.highlightTile
                                : const Color(0xFFE8EAED)),
                        foregroundColor:
                            _isReady ? Colors.white : taza.inkMuted,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      child: _busy
                          ? const SizedBox(
                              width: 22,
                              height: 22,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.3,
                                color: Colors.white,
                              ),
                            )
                          : const Text('Create Account'),
                    ),
                  ),

                  const SizedBox(height: 16),

                  Center(
                    child: TextButton(
                      key: const Key('create_account_goto_signin_btn'),
                      onPressed: _busy ? null : _switchToSignIn,
                      child: Text(
                        'Already have an account? Sign in',
                        style: TextStyle(
                          fontFamily: AppTheme.fontFamily,
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: taza.brand,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
