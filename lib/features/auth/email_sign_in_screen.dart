import 'package:flutter/material.dart';
import '../../core/error_humanizer.dart';
import '../../core/models.dart';
import '../../core/theme.dart';
import '../../core/user_toast.dart';
import '../../state/app_state.dart';
import '../../widgets/taza_animations.dart';
import 'create_account_screen.dart';

/// Dedicated Full-Screen Email & Password Sign-In (pushed via [TazaPageRoute]).
/// Features crisp pure-white hero, keyboard action chaining, live validation,
/// password visibility toggle, and calm inline error banners.
class EmailSignInScreen extends StatefulWidget {
  const EmailSignInScreen({
    super.key,
    this.initialEmail,
  });

  final String? initialEmail;

  @override
  State<EmailSignInScreen> createState() => _EmailSignInScreenState();
}

class _EmailSignInScreenState extends State<EmailSignInScreen> {
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _emailFocus = FocusNode();
  final _passwordFocus = FocusNode();

  bool _obscure = true;
  bool _busy = false;
  String? _errorBanner;
  bool _emailTouched = false;
  bool _passwordTouched = false;

  @override
  void initState() {
    super.initState();
    if (widget.initialEmail != null && widget.initialEmail!.trim().isNotEmpty) {
      _emailCtrl.text = widget.initialEmail!.trim();
    }
    _emailCtrl.addListener(_onFieldChanged);
    _passwordCtrl.addListener(_onFieldChanged);
  }

  void _onFieldChanged() {
    if (mounted) {
      setState(() {
        if (_errorBanner != null) _errorBanner = null;
      });
    }
  }

  @override
  void dispose() {
    _emailCtrl.removeListener(_onFieldChanged);
    _passwordCtrl.removeListener(_onFieldChanged);
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _emailFocus.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  String? get _emailError {
    if (!_emailTouched) return null;
    final v = _emailCtrl.text.trim();
    if (v.isEmpty) return 'Email address is required.';
    if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(v)) {
      return 'Enter a valid email address.';
    }
    return null;
  }

  String? get _passwordError {
    if (!_passwordTouched) return null;
    if (_passwordCtrl.text.length < 6) {
      return 'Password must be at least 6 characters.';
    }
    return null;
  }

  bool get _canSubmit {
    final email = _emailCtrl.text.trim();
    return email.contains('@') &&
        email.contains('.') &&
        _passwordCtrl.text.length >= 6 &&
        !_busy;
  }

  Future<void> _submit() async {
    setState(() {
      _emailTouched = true;
      _passwordTouched = true;
      _errorBanner = null;
    });

    final email = _emailCtrl.text.trim();
    final password = _passwordCtrl.text;
    if (!email.contains('@') || password.length < 6) {
      setState(() {
        _errorBanner = 'Enter a valid email and password (min 6 characters).';
      });
      return;
    }

    setState(() => _busy = true);
    try {
      final state = AppStateScope.of(context);
      final result = await state.api.loginShopper(
        email: email,
        password: password,
      );
      await state.setAuthSession(result);
      if (!mounted) return;
      UserToast.success('Signed in as ${result.shopper.name}');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      final clean = UserErrorHumanizer.humanize(
        e,
        fallback: 'Incorrect email or password. Please try again.',
      );
      setState(() => _errorBanner = clean);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _switchToCreateAccount() async {
    final created = await Navigator.of(context).pushReplacement<bool, bool>(
      TazaPageRoute<bool>(
        builder: (_) => CreateAccountScreen(
          initialEmail: _emailCtrl.text.trim(),
        ),
      ),
    );
    if (created == true && mounted && Navigator.of(context).canPop()) {
      Navigator.of(context).pop(true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = AppStateScope.of(context);
    final taza = context.taza;
    final authMethods = state.authMethods ?? const PublicAuthMethods();
    final storeName = state.activeStore?.name.trim().isNotEmpty == true
        ? state.activeStore!.name.trim()
        : (state.publicBrand?.brandName ?? 'SelfX Shop');

    return Scaffold(
      key: const Key('email_sign_in_screen'),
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
                  // Top Bar with Circular Back Button
                  Row(
                    children: [
                      Material(
                        color: taza.highlightTile,
                        shape: CircleBorder(
                          side: BorderSide(color: taza.border),
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          key: const Key('email_sign_in_back_btn'),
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

                  const SizedBox(height: 28),

                  // Clean Hero Emblem + Title
                  Container(
                    width: 54,
                    height: 54,
                    decoration: BoxDecoration(
                      color: taza.highlightTile,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: taza.border),
                    ),
                    child: Icon(
                      Icons.mail_outline_rounded,
                      size: 26,
                      color: taza.brand,
                    ),
                  ),
                  const SizedBox(height: 18),
                  Text(
                    'Welcome back',
                    style: TazaType.sectionTitle(size: 28, color: taza.ink),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Sign in with your email and password to sync orders, addresses, and wishlist.',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 14,
                      height: 1.45,
                      color: taza.inkMuted,
                    ),
                  ),

                  const SizedBox(height: 24),

                  // Inline Error Banner
                  if (_errorBanner != null) ...[
                    Container(
                      key: const Key('email_sign_in_error_banner'),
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

                  // Email Field
                  Text(
                    'Email address',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    key: const Key('auth_email_field'),
                    controller: _emailCtrl,
                    focusNode: _emailFocus,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.email],
                    onChanged: (_) {
                      if (!_emailTouched) _emailTouched = true;
                    },
                    onSubmitted: (_) => _passwordFocus.requestFocus(),
                    decoration: InputDecoration(
                      hintText: 'you@example.com',
                      prefixIcon: const Icon(Icons.email_outlined),
                      errorText: _emailError,
                      fillColor: taza.highlightTile,
                    ),
                  ),

                  const SizedBox(height: 16),

                  // Password Field
                  Text(
                    'Password',
                    style: TextStyle(
                      fontFamily: AppTheme.fontFamily,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: taza.ink,
                    ),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    key: const Key('auth_password_field'),
                    controller: _passwordCtrl,
                    focusNode: _passwordFocus,
                    obscureText: _obscure,
                    textInputAction: TextInputAction.done,
                    autofillHints: const [AutofillHints.password],
                    onChanged: (_) {
                      if (!_passwordTouched) _passwordTouched = true;
                    },
                    onSubmitted: (_) {
                      if (!_busy) _submit();
                    },
                    decoration: InputDecoration(
                      hintText: 'Enter your password',
                      prefixIcon: const Icon(Icons.lock_outline_rounded),
                      errorText: _passwordError,
                      fillColor: taza.highlightTile,
                      suffixIcon: IconButton(
                        key: const Key('email_sign_in_toggle_obscure'),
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

                  const SizedBox(height: 24),

                  // Primary Sign In CTA
                  SizedBox(
                    width: double.infinity,
                    height: 52,
                    child: FilledButton(
                      key: const Key('auth_email_login_btn'),
                      onPressed: _busy ? null : _submit,
                      style: FilledButton.styleFrom(
                        backgroundColor: _canSubmit
                            ? taza.brand
                            : (taza.isDark
                                ? taza.highlightTile
                                : const Color(0xFFE8EAED)),
                        foregroundColor:
                            _canSubmit ? Colors.white : taza.inkMuted,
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
                          : const Text('Sign In with Email'),
                    ),
                  ),

                  // Switch to Create Account (strictly gated by Super Admin allowRegistration!)
                  if (authMethods.allowRegistration) ...[
                    const SizedBox(height: 18),
                    Center(
                      child: TextButton(
                        key: const Key('email_sign_in_goto_register_btn'),
                        onPressed: _busy ? null : _switchToCreateAccount,
                        child: Text(
                          'New here? Create an account',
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
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
