import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/brand_config.dart';
import '../../core/models.dart';
import '../../core/pos_modal.dart';
import '../../core/theme.dart';
import '../../data/pos_api_client.dart';
import '../../widgets/pos_error_state.dart';

enum _AuthStep { signIn, register, pairTerminal, selectBranch, selectTerminal, selectWorkspace }

enum _SignInMethod { emailPassword, mobileOtp }

const List<String> _kStoreSectors = [
  'Supermarket & Grocery',
  'Apparel & Fashion',
  'Electronics & Mobile',
  'Pharmacy & Health',
  'General Retail',
];

/// Split-Screen Onboarding & Workspace Launcher (Exact Image 1 Aesthetic):
///   Left 50%: Vibrant primary purple hero panel (`#5B3CF5 -> #6D28D9`)
///   Right 50%: Soft lavender canvas (`#F6F4FF`) with centered elevated white card
///   Flow: Sign In (or Pair Terminal) -> Branch Selection -> Terminal Selection (if configured) -> RBAC Workspace Selection
class PosAuthScreen extends StatefulWidget {
  final String initialBaseUrl;
  final PosSession? existingSession;
  final bool startAtWorkspace;
  final ValueChanged<PosSession> onAuthenticated;
  final VoidCallback onToggleTheme;
  final VoidCallback? onSignOut;
  final PosApiClient Function(String baseUrl, String? token)? apiClientBuilder;

  const PosAuthScreen({
    super.key,
    required this.initialBaseUrl,
    this.existingSession,
    this.startAtWorkspace = false,
    required this.onAuthenticated,
    required this.onToggleTheme,
    this.onSignOut,
    this.apiClientBuilder,
  });

  @override
  State<PosAuthScreen> createState() => _PosAuthScreenState();
}

class _PosAuthScreenState extends State<PosAuthScreen> {
  late _AuthStep _step;
  _SignInMethod _signInMethod = _SignInMethod.emailPassword;
  late TextEditingController _serverCtrl;

  // Sign In (Email/Password)
  final _identifierCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  bool _obscurePassword = true;

  // Sign In (Mobile OTP)
  final _otpPhoneCtrl = TextEditingController();
  final _otpCodeCtrl = TextEditingController();
  bool _loginOtpSent = false;
  String? _loginDevOtp;

  // Register / Create Store Account
  final _regBusinessCtrl = TextEditingController();
  final _regSlugCtrl = TextEditingController();
  final _regOwnerCtrl = TextEditingController();
  final _regEmailCtrl = TextEditingController();
  final _regPhoneCtrl = TextEditingController();
  final _regOtpCtrl = TextEditingController();
  final _regPasswordCtrl = TextEditingController();
  bool _regSlugManuallyEdited = false;
  bool _obscureRegPassword = true;
  String _regStoreType = _kStoreSectors.first;
  bool _regSeedDemo = true;
  bool _regOtpSending = false;
  bool _regOtpVerifying = false;
  bool _regOtpSent = false;
  bool _regOtpVerified = false;
  String? _regDevOtp;

  bool _busy = false;
  String? _error;
  String? _notice;

  // Super Admin public auth & registration policy (fail-open defaults)
  bool _allowEmailPassword = true;
  bool _allowPhoneOtp = true;
  bool _allowRegistration = true;
  bool _requireEmailVerification = false;
  bool _requireAdminApproval = false;
  int _authMethodsLoadSeq = 0;

  // Authenticated intermediate state across Branch -> Terminal -> Workspace steps
  String? _token;
  String? _tokenExpiresAt;
  String? _tenantId;
  String _tenantName = BrandConfig.appName;
  String? _tenantLogoUrl;
  String? _tenantDarkLogoUrl;
  bool _showStoreNameWithLogo = true;
  PosUser? _user;
  bool _isPairedTerminal = false;
  Map<String, bool> _businessFeatures = const {};
  List<PosStore> _branches = [];
  PosStore? _selectedBranch;
  List<PosTerminal> _terminals = [];
  PosTerminal? _selectedTerminal;

  // Pairing flow state
  String? _pairCodeDisplay;
  String? _pairRawCode;
  String? _pairPollToken;
  int _pairSecondsLeft = 900;
  Timer? _pollTimer;
  Timer? _countdownTimer;

  @override
  void initState() {
    super.initState();
    _serverCtrl = TextEditingController(
      text: widget.existingSession?.baseUrl ?? widget.initialBaseUrl,
    );
    if (widget.startAtWorkspace && widget.existingSession != null) {
      final s = widget.existingSession!;
      _step = _AuthStep.selectWorkspace;
      _token = s.token;
      _tokenExpiresAt = s.tokenExpiresAt;
      _tenantId = s.tenantId;
      _tenantName = s.tenantName;
      _tenantLogoUrl = s.tenantLogoUrl;
      _tenantDarkLogoUrl = s.tenantDarkLogoUrl;
      _showStoreNameWithLogo = s.showStoreNameWithLogo;
      _user = s.user;
      _isPairedTerminal = s.isPairedTerminal;
      _businessFeatures = s.businessFeatures;
      _selectedBranch = PosStore(
        id: s.storeId,
        name: s.storeName,
        code: 'MAIN',
        locationRole: s.locationRole,
      );
      if (s.terminalId != null && s.terminalId!.isNotEmpty) {
        _selectedTerminal = PosTerminal(
          id: s.terminalId!,
          name: s.terminalName ?? 'Terminal',
          code: s.terminalCode ?? 'T1',
        );
      }
      _hydrateExistingBranchesAndTerminals();
    } else {
      _step = _AuthStep.signIn;
      unawaited(_loadPublicAuthMethods());
    }
  }

  @override
  void dispose() {
    _stopPairingTimers();
    _serverCtrl.dispose();
    _identifierCtrl.dispose();
    _passwordCtrl.dispose();
    _otpPhoneCtrl.dispose();
    _otpCodeCtrl.dispose();
    _regBusinessCtrl.dispose();
    _regSlugCtrl.dispose();
    _regOwnerCtrl.dispose();
    _regEmailCtrl.dispose();
    _regPhoneCtrl.dispose();
    _regOtpCtrl.dispose();
    _regPasswordCtrl.dispose();
    super.dispose();
  }

  void _stopPairingTimers() {
    _pollTimer?.cancel();
    _countdownTimer?.cancel();
    _pollTimer = null;
    _countdownTimer = null;
  }

  PosApiClient get _api {
    final baseUrl = BrandConfig.normalizeBaseUrl(_serverCtrl.text.trim());
    if (widget.apiClientBuilder != null) {
      return widget.apiClientBuilder!(baseUrl, _token);
    }
    return PosApiClient(baseUrl: baseUrl, token: _token);
  }

  Future<void> _loadPublicAuthMethods() async {
    final seq = ++_authMethodsLoadSeq;
    final methods = await _api.fetchPublicAuthMethods();
    if (!mounted || seq != _authMethodsLoadSeq) return;

    final emailEnabled = methods['email_password'] != false;
    final phoneEnabled = methods['phone_otp'] != false;
    final regEnabled = methods['allow_registration'] != false;
    final reqEmailVerify = methods['require_email_verification'] == true;
    final reqAdminApproval = methods['require_admin_approval'] == true;

    setState(() {
      _allowEmailPassword = emailEnabled;
      _allowPhoneOtp = phoneEnabled;
      _allowRegistration = regEnabled;
      _requireEmailVerification = reqEmailVerify;
      _requireAdminApproval = reqAdminApproval;

      if (!_allowRegistration && _step == _AuthStep.register) {
        _step = _AuthStep.signIn;
        _error = null;
      }

      if (!_allowEmailPassword && _allowPhoneOtp) {
        _signInMethod = _SignInMethod.mobileOtp;
      } else if (!_allowPhoneOtp && _allowEmailPassword) {
        _signInMethod = _SignInMethod.emailPassword;
      }

      if (!_allowPhoneOtp) {
        _loginOtpSent = false;
        _loginDevOtp = null;
        _otpCodeCtrl.clear();
        _regOtpSent = false;
        _regOtpVerified = false;
        _regDevOtp = null;
        _regOtpCtrl.clear();
      }
    });
  }

  Future<void> _hydrateExistingBranchesAndTerminals() async {
    if (_selectedBranch == null || _token == null) return;
    try {
      final boot = await _api.bootstrap(_selectedBranch!.id);
      if (!mounted) return;
      final stores = (boot['stores'] as List? ?? const [])
          .map((e) => PosStore.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final terms = (boot['terminals'] as List? ?? const [])
          .map((e) => PosTerminal.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final storeMap = boot['store'] is Map
          ? Map<String, dynamic>.from(boot['store'] as Map)
          : null;
      final hydratedStore = storeMap != null ? PosStore.fromJson(storeMap) : null;
      final userMap = boot['user'] is Map
          ? Map<String, dynamic>.from(boot['user'] as Map)
          : null;
      final tenantMap = boot['tenant'] is Map
          ? Map<String, dynamic>.from(boot['tenant'] as Map)
          : null;
      setState(() {
        if (stores.isNotEmpty) {
          _branches = stores;
          _selectedBranch = stores.firstWhere(
            (b) => b.id == _selectedBranch!.id,
            orElse: () => hydratedStore ?? stores.first,
          );
        } else if (hydratedStore != null) {
          _selectedBranch = hydratedStore;
        }
        if (hydratedStore != null && _selectedBranch?.id == hydratedStore.id) {
          _selectedBranch = hydratedStore;
        }
        _terminals = (_selectedBranch?.isWarehouse ?? false) ? const [] : terms;
        if (userMap != null) _user = PosUser.fromJson(userMap);
        if (boot['business_features'] is Map) {
          _businessFeatures = parseBusinessFeatures(boot['business_features']);
        }
        if (tenantMap != null) {
          _tenantName = (tenantMap['name'] ?? _tenantName).toString();
          _tenantLogoUrl = tenantMap['logo_url']?.toString();
          _tenantDarkLogoUrl = tenantMap['logo_dark_url']?.toString();
          _showStoreNameWithLogo = tenantMap['show_store_name_with_logo'] != false;
        }
      });
    } catch (_) {}
  }

  static String _slugify(String raw) {
    final cleaned = raw
        .toLowerCase()
        .trim()
        .replaceAll(RegExp(r'[^a-z0-9]+'), '-')
        .replaceAll(RegExp(r'^-+|-+$'), '');
    return cleaned.length > 40 ? cleaned.substring(0, 40) : cleaned;
  }

  static String _digitsOnly(String raw) {
    final digits = raw.replaceAll(RegExp(r'\D'), '');
    if (digits.length > 10 && digits.startsWith('91')) {
      return digits.substring(digits.length - 10);
    }
    return digits;
  }

  /// Hydrates session state from token-login, phone OTP verify, or register-tenant payload.
  void _applyAuthPayload(
    Map<String, dynamic> data, {
    bool openWorkspaceDirectlyIfSingle = false,
  }) {
    final verificationRequired = data['verification_required'] == true ||
        data['requires_email_verification'] == true;
    final approvalRequired = data['approval_required'] == true ||
        data['pending_approval'] == true;
    final token = (data['token'] ?? '').toString().trim();
    if (token.isEmpty || verificationRequired || approvalRequired) {
      final serverMessage = (data['message'] ?? '').toString().trim();
      final String fallbackMessage;
      if (verificationRequired && approvalRequired) {
        fallbackMessage =
            'Store created! Please confirm your email and wait for platform admin approval before signing in.';
      } else if (verificationRequired) {
        fallbackMessage =
            'Store created! Please confirm your email before signing in.';
      } else if (approvalRequired) {
        fallbackMessage =
            'Store created! A platform admin must approve your store before you can sign in.';
      } else {
        fallbackMessage =
            'Store account created! Please confirm your email or wait for approval before signing in.';
      }
      setState(() {
        _busy = false;
        _error = null;
        _notice = serverMessage.isNotEmpty ? serverMessage : fallbackMessage;
        _step = _AuthStep.signIn;
      });
      return;
    }

    final tenant = data['tenant'] is Map
        ? Map<String, dynamic>.from(data['tenant'] as Map)
        : const <String, dynamic>{};
    final userMap = data['user'] is Map
        ? Map<String, dynamic>.from(data['user'] as Map)
        : const <String, dynamic>{};
    final user = PosUser.fromJson(userMap);

    final stores = <PosStore>[];
    if (data['stores'] is List) {
      for (final s in (data['stores'] as List)) {
        if (s is Map) {
          stores.add(PosStore.fromJson(Map<String, dynamic>.from(s)));
        }
      }
    } else if (data['branches'] is List) {
      for (final s in (data['branches'] as List)) {
        if (s is Map) {
          stores.add(PosStore.fromJson(Map<String, dynamic>.from(s)));
        }
      }
    } else if (data['store'] is Map) {
      stores.add(PosStore.fromJson(Map<String, dynamic>.from(data['store'] as Map)));
    } else if (data['branch'] is Map) {
      stores.add(PosStore.fromJson(Map<String, dynamic>.from(data['branch'] as Map)));
    } else {
      final fallbackStoreId = (data['active_store_id'] ?? data['branch_id'] ?? '').toString();
      if (fallbackStoreId.isNotEmpty) {
        stores.add(PosStore(
          id: fallbackStoreId,
          name: (tenant['name'] ?? 'Main Store').toString(),
          code: 'MAIN',
        ));
      }
    }

    if (stores.isEmpty) {
      throw const PosApiException('No active retail branches found for this account.');
    }

    final parsedTerminals = <PosTerminal>[];
    if (data['terminals'] is List) {
      for (final t in (data['terminals'] as List)) {
        if (t is Map) {
          parsedTerminals.add(PosTerminal.fromJson(Map<String, dynamic>.from(t)));
        }
      }
    } else if (data['terminal'] is Map) {
      parsedTerminals.add(PosTerminal.fromJson(Map<String, dynamic>.from(data['terminal'] as Map)));
    } else if (data['terminal_id'] != null && data['terminal_id'].toString().isNotEmpty) {
      parsedTerminals.add(PosTerminal(
        id: data['terminal_id'].toString(),
        name: 'Counter 1',
        code: 'T1',
      ));
    }

    final singleDarkStore = stores.length == 1 &&
        isDarkStoreOrWarehouseStaff(user, store: stores.first);
    final jumpToWorkspace =
        (openWorkspaceDirectlyIfSingle || singleDarkStore) && stores.length == 1;
    final defaultBranch = jumpToWorkspace ? stores.first : null;
    final defaultTerminal = jumpToWorkspace &&
            !singleDarkStore &&
            parsedTerminals.isNotEmpty &&
            !parsedTerminals.first.hasPin
        ? parsedTerminals.first
        : null;

    setState(() {
      _token = token;
      _tokenExpiresAt =
          (data['expires_at'] ?? data['token_expires_at'])?.toString().trim();
      _tenantId = (tenant['id'] ?? data['store_id'] ?? '').toString();
      _tenantName = (tenant['name'] ?? 'SelfX Retail').toString();
      _tenantLogoUrl = tenant['logo_url']?.toString();
      _tenantDarkLogoUrl = tenant['logo_dark_url']?.toString();
      _showStoreNameWithLogo = tenant['show_store_name_with_logo'] != false;
      _user = user;
      _isPairedTerminal = false;
      if (data['business_features'] is Map) {
        _businessFeatures = parseBusinessFeatures(data['business_features']);
      }
      _branches = stores;
      _selectedBranch = defaultBranch;
      _terminals = singleDarkStore ? const [] : parsedTerminals;
      _selectedTerminal = defaultTerminal;
      _busy = false;
      _error = null;
      _notice = null;
      _step = jumpToWorkspace ? _AuthStep.selectWorkspace : _AuthStep.selectBranch;
    });

    if (singleDarkStore && defaultBranch != null) {
      _tryAutoLandDarkStore(user, defaultBranch);
    }
  }

  /// Automatically launches Store Display when signing in as a `warehouse_manager`
  /// or into a `warehouse` / `dark_store` location (when permitted). Staff can still
  /// switch to any other permitted workspace via the Back / Workspaces button.
  bool _tryAutoLandDarkStore(PosUser? user, PosStore? branch) {
    if (user == null || branch == null) return false;
    if (!isDarkStoreOrWarehouseStaff(user, store: branch)) return false;
    final preferred = defaultWorkspaceFor(
      user,
      store: branch,
      businessFeatures: _businessFeatures,
    );
    if (preferred == null || preferred.kind != PosWorkspaceKind.storeDisplay) {
      return false;
    }
    _launchWorkspace(preferred);
    return true;
  }

  Future<void> _handleSignIn() async {
    final identifier = _identifierCtrl.text.trim();
    final password = _passwordCtrl.text;
    if (identifier.isEmpty || password.isEmpty) {
      setState(() {
        _error = 'Enter your email or phone number and password.';
        _notice = null;
      });
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final data = await _api.directTokenLogin(
        identifier: identifier,
        password: password,
        deviceName: 'SelfX POS Terminal',
      );
      if (!mounted) return;
      _applyAuthPayload(data);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = humanizePosError(e);
        });
      }
    }
  }

  Future<void> _handleSendLoginOtp() async {
    final phone = _digitsOnly(_otpPhoneCtrl.text);
    if (phone.length != 10) {
      setState(() {
        _error = 'Enter a valid 10-digit mobile number.';
        _notice = null;
      });
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
      _loginDevOtp = null;
    });
    try {
      final data = await _api.requestPhoneOtp(phone: phone, purpose: 'staff');
      if (!mounted) return;
      final devCode = kDebugMode ? data['code']?.toString().trim() : null;
      setState(() {
        _busy = false;
        _loginOtpSent = true;
        _loginDevOtp =
            (kDebugMode && devCode != null && devCode.isNotEmpty) ? devCode : null;
        _notice = (data['message'] ?? '6-digit verification code sent to +91 $phone.').toString();
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = humanizePosError(e);
        });
      }
    }
  }

  Future<void> _handleVerifyLoginOtp() async {
    final phone = _digitsOnly(_otpPhoneCtrl.text);
    final code = _otpCodeCtrl.text.trim();
    if (phone.length != 10) {
      setState(() => _error = 'Enter a valid 10-digit mobile number.');
      return;
    }
    if (!RegExp(r'^\d{6}$').hasMatch(code)) {
      setState(() => _error = 'Enter the 6-digit OTP code sent to your mobile.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final data = await _api.verifyPhoneOtp(
        phone: phone,
        code: code,
        purpose: 'staff',
        deviceName: 'SelfX POS Terminal',
      );
      if (!mounted) return;
      _applyAuthPayload(data);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = humanizePosError(e);
        });
      }
    }
  }

  Future<void> _handleSendRegOtp() async {
    final phone = _digitsOnly(_regPhoneCtrl.text);
    if (phone.length != 10) {
      setState(() {
        _error = 'Enter a valid 10-digit mobile number to verify via OTP.';
        _notice = null;
      });
      return;
    }
    setState(() {
      _regOtpSending = true;
      _error = null;
      _notice = null;
      _regDevOtp = null;
    });
    try {
      final data = await _api.requestPhoneOtp(phone: phone, purpose: 'register');
      if (!mounted) return;
      final devCode = kDebugMode ? data['code']?.toString().trim() : null;
      setState(() {
        _regOtpSending = false;
        _regOtpSent = true;
        _regDevOtp =
            (kDebugMode && devCode != null && devCode.isNotEmpty) ? devCode : null;
        _notice = 'Verification code sent to +91 $phone.';
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _regOtpSending = false;
          _error = humanizePosError(e);
        });
      }
    }
  }

  Future<void> _handleVerifyRegOtp() async {
    final phone = _digitsOnly(_regPhoneCtrl.text);
    final code = _regOtpCtrl.text.trim();
    if (!RegExp(r'^\d{6}$').hasMatch(code)) {
      setState(() => _error = 'Enter the 6-digit verification code.');
      return;
    }
    setState(() {
      _regOtpVerifying = true;
      _error = null;
      _notice = null;
    });
    try {
      await _api.verifyPhoneOtp(
        phone: phone,
        code: code,
        purpose: 'register',
      );
      if (!mounted) return;
      setState(() {
        _regOtpVerifying = false;
        _regOtpVerified = true;
        _regDevOtp = null;
        _notice = 'Mobile number +91 $phone verified.';
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _regOtpVerifying = false;
          _error = humanizePosError(e);
        });
      }
    }
  }

  Future<void> _handleRegister() async {
    final businessName = _regBusinessCtrl.text.trim();
    final slug = _regSlugCtrl.text.trim().toLowerCase();
    final ownerName = _regOwnerCtrl.text.trim();
    final email = _regEmailCtrl.text.trim();
    final rawPhone = _regPhoneCtrl.text.trim();
    final phone = _digitsOnly(rawPhone);
    final password = _regPasswordCtrl.text;

    if (businessName.isEmpty) {
      setState(() => _error = 'Enter your business or store name.');
      return;
    }
    if (slug.isNotEmpty && !RegExp(r'^[a-z0-9]+(?:-[a-z0-9]+)*$').hasMatch(slug)) {
      setState(() => _error = 'Store URL slug can only contain lowercase letters, numbers, and hyphens.');
      return;
    }
    if (ownerName.isEmpty) {
      setState(() => _error = 'Enter the store owner full name.');
      return;
    }
    if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email)) {
      setState(() => _error = 'Enter a valid email address.');
      return;
    }
    if (rawPhone.isNotEmpty && phone.length != 10) {
      setState(() => _error = 'Enter a valid 10-digit mobile number or leave it blank.');
      return;
    }
    if (password.length < 8) {
      setState(() => _error = 'Password must be at least 8 characters long.');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final data = await _api.registerTenant(
        businessName: businessName,
        slug: slug.isNotEmpty ? slug : null,
        ownerName: ownerName,
        email: email,
        password: password,
        phone: phone.isNotEmpty ? phone : null,
        otp: (_allowPhoneOtp && _regOtpCtrl.text.trim().isNotEmpty)
            ? _regOtpCtrl.text.trim()
            : null,
        storeType: _regStoreType,
        seedDemo: _regSeedDemo,
        deviceName: 'SelfX POS Terminal',
      );
      if (!mounted) return;
      _applyAuthPayload(data, openWorkspaceDirectlyIfSingle: true);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = humanizePosError(e);
        });
      }
    }
  }

  Future<void> _selectBranch(PosStore branch) async {
    setState(() {
      _busy = true;
      _error = null;
      _selectedBranch = branch;
      _selectedTerminal = null;
    });
    try {
      var activeBranch = branch;
      // Refresh permissions & location_role scoped to this branch via bootstrap
      try {
        final boot = await _api.bootstrap(branch.id);
        if (boot['user'] is Map) {
          _user = PosUser.fromJson(Map<String, dynamic>.from(boot['user'] as Map));
        }
        if (boot['store'] is Map) {
          activeBranch = PosStore.fromJson(Map<String, dynamic>.from(boot['store'] as Map));
        }
        if (boot['business_features'] is Map) {
          _businessFeatures = parseBusinessFeatures(boot['business_features']);
        }
      } catch (_) {}

      final isDarkStore = _user != null &&
          isDarkStoreOrWarehouseStaff(_user!, store: activeBranch);
      final terms = (activeBranch.isWarehouse || isDarkStore)
          ? const <PosTerminal>[]
          : await _api.fetchTerminals(activeBranch.id, kind: 'pos');

      if (!mounted) return;
      setState(() {
        _selectedBranch = activeBranch;
        _terminals = terms;
        _busy = false;
        _step = (!activeBranch.isWarehouse && !isDarkStore && terms.isNotEmpty)
            ? _AuthStep.selectTerminal
            : _AuthStep.selectWorkspace;
      });
      if (isDarkStore) {
        _tryAutoLandDarkStore(_user, activeBranch);
      }
    } catch (_) {
      // If terminals endpoint unavailable, proceed smoothly to Workspace selection
      if (mounted) {
        final activeBranch = _selectedBranch;
        setState(() {
          _terminals = const [];
          _busy = false;
          _step = _AuthStep.selectWorkspace;
        });
        _tryAutoLandDarkStore(_user, activeBranch);
      }
    }
  }

  Future<void> _selectTerminal(PosTerminal terminal) async {
    if (terminal.hasPin && _selectedBranch != null) {
      final verified = await _promptTerminalPin(terminal);
      if (verified != true) return;
    }
    if (!mounted) return;
    setState(() {
      _selectedTerminal = terminal;
      _error = null;
      _step = _AuthStep.selectWorkspace;
    });
  }

  Future<bool?> _promptTerminalPin(PosTerminal terminal) async {
    final pinCtrl = TextEditingController();
    String? pinErr;
    var checking = false;

    Future<void> submitPin(BuildContext ctx, StateSetter setModal) async {
      if (checking) return;
      final pin = pinCtrl.text.trim();
      if (pin.length != 4 || !RegExp(r'^\d{4}$').hasMatch(pin)) {
        setModal(() => pinErr = 'Enter 4-digit terminal PIN');
        return;
      }
      setModal(() {
        checking = true;
        pinErr = null;
      });
      try {
        await _api.verifyTerminalPin(_selectedBranch!.id, terminal.id, pin);
        if (ctx.mounted) Navigator.of(ctx).pop(true);
      } catch (e) {
        if (!ctx.mounted) return;
        setModal(() {
          checking = false;
          pinErr = humanizePosError(e);
        });
      }
    }

    try {
      return await PosModal.show<bool>(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setModal) => PosGradientModal(
            eyebrow: 'TERMINAL SECURITY',
            title: 'Unlock ${terminal.name}',
            subtitle: 'Code ${terminal.code} · Enter 4-digit terminal PIN',
            icon: Icons.lock_outline_rounded,
            maxWidth: 410,
            maxHeight: 380,
            onClose: checking ? null : () => Navigator.of(ctx).pop(false),
            body: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: pinCtrl,
                    autofocus: true,
                    obscureText: true,
                    maxLength: 4,
                    keyboardType: TextInputType.number,
                    inputFormatters: [
                      FilteringTextInputFormatter.digitsOnly,
                      LengthLimitingTextInputFormatter(4),
                    ],
                    textAlign: TextAlign.center,
                    style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, letterSpacing: 10),
                    decoration: const InputDecoration(
                      hintText: '••••',
                      counterText: '',
                    ),
                    onChanged: (val) {
                      if (val.length == 4) {
                        unawaited(submitPin(ctx, setModal));
                      }
                    },
                    onSubmitted: (_) => submitPin(ctx, setModal),
                  ),
                  if (pinErr != null) ...[
                    const SizedBox(height: 10),
                    Text(pinErr!, style: const TextStyle(color: PosTheme.rose, fontSize: 12, fontWeight: FontWeight.w600)),
                  ],
                ],
              ),
            ),
            footer: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: checking ? null : () => Navigator.of(ctx).pop(false),
                  child: const Text('Cancel'),
                ),
                const SizedBox(width: 8),
                ElevatedButton(
                  onPressed: checking ? null : () => submitPin(ctx, setModal),
                  child: Text(checking ? 'Verifying...' : 'Unlock Terminal'),
                ),
              ],
            ),
          ),
        ),
      );
    } finally {
      pinCtrl.dispose();
    }
  }

  void _launchWorkspace(PosWorkspaceOption option) {
    if (_token == null || _selectedBranch == null || _user == null) return;
    final session = PosSession(
      baseUrl: BrandConfig.normalizeBaseUrl(_serverCtrl.text.trim()),
      token: _token!,
      tokenExpiresAt: _tokenExpiresAt,
      tenantId: _tenantId ?? '',
      tenantName: _tenantName,
      tenantLogoUrl: _tenantLogoUrl,
      tenantDarkLogoUrl: _tenantDarkLogoUrl,
      showStoreNameWithLogo: _showStoreNameWithLogo,
      storeId: _selectedBranch!.id,
      storeName: _selectedBranch!.name,
      locationRole: _selectedBranch!.locationRole,
      terminalId: _selectedTerminal?.id,
      terminalName: _selectedTerminal?.name,
      terminalCode: _selectedTerminal?.code,
      isPairedTerminal: _isPairedTerminal,
      user: _user!,
      activeWorkspace: option.kind.name,
      businessFeatures: _businessFeatures,
    );
    widget.onAuthenticated(session);
  }

  // ==================== PAIRING FLOW ====================

  Future<void> _startPairing() async {
    _stopPairingTimers();
    setState(() {
      _step = _AuthStep.pairTerminal;
      _busy = true;
      _error = null;
      _notice = null;
      _pairCodeDisplay = null;
    });
    try {
      final data = await _api.generatePairCode();
      if (!mounted) return;
      setState(() {
        _pairCodeDisplay = (data['pairing_code'] ?? '').toString();
        _pairRawCode = (data['raw_code'] ?? '').toString();
        _pairPollToken = (data['token'] ?? '').toString();
        _pairSecondsLeft = (data['expires_in_seconds'] as num? ?? 900).round();
        _busy = false;
      });
      _countdownTimer = Timer.periodic(const Duration(seconds: 1), (_) {
        if (!mounted) return;
        if (_pairSecondsLeft <= 1) {
          _stopPairingTimers();
          setState(() => _error = 'Pairing code expired. Tap Generate New Code.');
        } else {
          setState(() => _pairSecondsLeft--);
        }
      });
      _pollTimer = Timer.periodic(const Duration(seconds: 3), (_) => _pollClaim());
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = humanizePosError(e);
        });
      }
    }
  }

  Future<void> _pollClaim() async {
    if (_pairRawCode == null || _pairPollToken == null) return;
    try {
      final data = await _api.claimPairToken(
        code: _pairRawCode!,
        pollToken: _pairPollToken!,
        deviceName: 'SelfX POS Terminal',
      );
      if (data['paired'] == true && data['token'] != null) {
        _stopPairingTimers();
        final counter = Map<String, dynamic>.from(data['counter'] as Map);
        final tenant = data['tenant'] is Map
            ? Map<String, dynamic>.from(data['tenant'] as Map)
            : const <String, dynamic>{};
        final user = PosUser.fromJson(Map<String, dynamic>.from(data['user'] as Map));
        final terminalId =
            (counter['terminal_id'] ?? counter['counter_id'] ?? counter['id'] ?? '').toString();
        final terminalName =
            (counter['counter_name'] ?? counter['name'] ?? 'Counter 1').toString();
        final terminalCode =
            (counter['counter_code'] ?? counter['code'] ?? 'T1').toString();
        final branch = PosStore(
          id: (counter['store_id'] ?? counter['branch_id'] ?? '').toString(),
          name: (counter['store_name'] ?? counter['branch_name'] ?? 'Store').toString(),
          code: (counter['store_code'] ?? counter['branch_code'] ?? terminalCode).toString(),
          locationRole: (counter['location_role'] ?? 'store').toString().toLowerCase().trim(),
        );
        final term = PosTerminal(
          id: terminalId,
          name: terminalName,
          code: terminalCode,
          hasPin: counter['has_pin'] == true,
          isPaired: true,
        );
        if (!mounted) return;
        setState(() {
          _token = data['token'].toString();
          _tokenExpiresAt =
              (data['expires_at'] ?? data['token_expires_at'])?.toString().trim();
          _tenantId = (counter['tenant_id'] ?? tenant['id'] ?? '').toString();
          _tenantName = (counter['tenant_name'] ?? tenant['name'] ?? 'SelfX Retail').toString();
          _tenantLogoUrl = tenant['logo_url']?.toString();
          _tenantDarkLogoUrl = tenant['logo_dark_url']?.toString();
          _user = user;
          _isPairedTerminal = true;
          if (data['business_features'] is Map) {
            _businessFeatures = parseBusinessFeatures(data['business_features']);
          }
          _branches = [branch];
          _selectedBranch = branch;
          _terminals = [term];
          _selectedTerminal = term;
          _step = _AuthStep.selectWorkspace;
        });
        _tryAutoLandDarkStore(user, branch);
      }
    } catch (_) {}
  }

  Future<void> _openServerSetupDialog() async {
    if (!BrandConfig.allowServerSwitch) return;
    final updated = await PosModal.show<String>(
      context: context,
      builder: (ctx) => _ServerSetupDialog(initialUrl: _serverCtrl.text),
    );

    if (updated != null && updated.isNotEmpty) {
      final previousNormalized = BrandConfig.normalizeBaseUrl(_serverCtrl.text);
      final hostChanged = updated != previousNormalized;
      if (hostChanged && (_token != null || widget.existingSession != null)) {
        // Force full logout + token wipe before pointing at a different host (`F-07`).
        widget.onSignOut?.call();
      }
      if (!mounted) return;
      setState(() {
        _serverCtrl.text = updated;
        if (hostChanged) {
          _token = null;
          _tokenExpiresAt = null;
          _user = null;
          _branches = [];
          _selectedBranch = null;
          _terminals = [];
          _selectedTerminal = null;
          _isPairedTerminal = false;
          _step = _AuthStep.signIn;
        }
        _error = null;
      });
      unawaited(_loadPublicAuthMethods());
    }
  }

  // ==================== BUILD ====================

  @override
  Widget build(BuildContext context) {
    final isWide = MediaQuery.of(context).size.width >= 840;
    final dark = PosTheme.isDark(context);
    final rightBg = dark ? PosTheme.canvasDark : PosTheme.lavenderCanvas;

    return Scaffold(
      backgroundColor: rightBg,
      body: isWide
          ? Row(
              children: [
                Expanded(child: _buildHeroLeftPanel()),
                Expanded(child: _buildRightCardArea(rightBg)),
              ],
            )
          : Column(
              children: [
                _buildCompactTopHero(),
                Expanded(child: _buildRightCardArea(rightBg)),
              ],
            ),
    );
  }

  (String title, String subtitle) get _heroCopy {
    switch (_step) {
      case _AuthStep.signIn:
        return (
          'Welcome back!',
          'Sign in to access your retail counter and keep your operations in sync.',
        );
      case _AuthStep.register:
        return (
          'Launch your store',
          'Create your retail store account in seconds — optionally preloaded with demo products so you can test POS billing right away.',
        );
      case _AuthStep.pairTerminal:
        return (
          'Pair POS Terminal',
          'Link this counter device to your store in seconds using a one-time 6-digit pairing code.',
        );
      case _AuthStep.selectBranch:
        return (
          'Choose your branch',
          'Pick the active retail store location for live inventory, GST invoicing, and register shifts.',
        );
      case _AuthStep.selectTerminal:
        return (
          'Select POS terminal',
          'Choose your billing counter terminal at ${_selectedBranch?.name ?? 'this branch'} to lock register numbering & hardware.',
        );
      case _AuthStep.selectWorkspace:
        return (
          'Choose workspace',
          'Only workspaces authorized for your staff role are shown. Switch anytime from the Home button.',
        );
    }
  }

  int get _stepIndex {
    switch (_step) {
      case _AuthStep.signIn:
      case _AuthStep.register:
      case _AuthStep.pairTerminal:
        return 1;
      case _AuthStep.selectBranch:
        return 2;
      case _AuthStep.selectTerminal:
        return 3;
      case _AuthStep.selectWorkspace:
        return 4;
    }
  }

  Widget _buildHeroLeftPanel() {
    final (title, subtitle) = _heroCopy;
    return Container(
      decoration: const BoxDecoration(gradient: PosTheme.heroGradient),
      padding: const EdgeInsets.symmetric(horizontal: 56, vertical: 44),
      child: Stack(
        children: [
          // Subtle ambient decorative circles
          Positioned(
            top: -90,
            right: -70,
            child: Container(
              width: 280,
              height: 280,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: Colors.white.withValues(alpha: 0.05),
              ),
            ),
          ),
          Positioned(
            bottom: -110,
            left: -80,
            child: Container(
              width: 320,
              height: 320,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: Colors.white.withValues(alpha: 0.04),
              ),
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Subtle top brand bar
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.point_of_sale_rounded, color: Colors.white, size: 15),
                        const SizedBox(width: 6),
                        Text(
                          _tenantName,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const Spacer(),
              // Exact Image 1 Hero Typography
              Text(
                title,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 42,
                  fontWeight: FontWeight.w800,
                  letterSpacing: -1.1,
                  height: 1.12,
                ),
              ),
              const SizedBox(height: 14),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Text(
                  subtitle,
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.86),
                    fontSize: 15.5,
                    height: 1.5,
                    fontWeight: FontWeight.w400,
                  ),
                ),
              ),
              const SizedBox(height: 32),
              // Active context summary pills once signed in
              if (_stepIndex > 1)
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    if (_user != null)
                      _heroPill(Icons.person_outline_rounded, '${_user!.name} (${_user!.role})'),
                    if (_selectedBranch != null)
                      _heroPill(Icons.storefront_rounded, _selectedBranch!.name),
                    if (_selectedTerminal != null)
                      _heroPill(Icons.desktop_windows_rounded, '${_selectedTerminal!.name} · ${_selectedTerminal!.code}'),
                  ],
                ),
              const Spacer(),
              // Progress indicator dots
              Row(
                children: List.generate(4, (idx) {
                  final active = idx + 1 == _stepIndex;
                  final done = idx + 1 < _stepIndex;
                  return AnimatedContainer(
                    duration: const Duration(milliseconds: 220),
                    margin: const EdgeInsets.only(right: 8),
                    width: active ? 28 : 8,
                    height: 8,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(999),
                      color: active
                          ? Colors.white
                          : Colors.white.withValues(alpha: done ? 0.65 : 0.25),
                    ),
                  );
                }),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _heroPill(IconData icon, String label) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: Colors.white.withValues(alpha: 0.22)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, color: Colors.white, size: 14),
          const SizedBox(width: 6),
          Text(
            label,
            style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
  }

  Widget _buildCompactTopHero() {
    final (title, subtitle) = _heroCopy;
    return Container(
      width: double.infinity,
      decoration: const BoxDecoration(gradient: PosTheme.heroGradient),
      padding: const EdgeInsets.fromLTRB(24, 42, 24, 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 26,
              fontWeight: FontWeight.w800,
              letterSpacing: -0.6,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            subtitle,
            style: TextStyle(color: Colors.white.withValues(alpha: 0.85), fontSize: 13),
          ),
        ],
      ),
    );
  }

  Widget _buildRightCardArea(Color rightBg) {
    final dark = PosTheme.isDark(context);
    return Stack(
      children: [
        Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 28),
            child: ConstrainedBox(
              constraints: BoxConstraints(
                maxWidth: _step == _AuthStep.selectWorkspace
                    ? 540
                    : (_step == _AuthStep.register ? 480 : 440),
              ),
              child: Container(
                padding: const EdgeInsets.fromLTRB(30, 32, 30, 28),
                decoration: BoxDecoration(
                  color: dark ? PosTheme.surfaceDark : Colors.white,
                  borderRadius: BorderRadius.circular(28),
                  border: Border.all(
                    color: dark ? PosTheme.borderDark : const Color(0xFFECE9FA),
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: const Color(0xFF5B3CF5).withValues(alpha: dark ? 0.14 : 0.08),
                      blurRadius: 42,
                      offset: const Offset(0, 14),
                    ),
                  ],
                ),
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 220),
                  child: _buildActiveCardBody(),
                ),
              ),
            ),
          ),
        ),
        // Subtle top-right theme toggle
        Positioned(
          top: 16,
          right: 16,
          child: IconButton(
            tooltip: 'Switch Light / Dark Mode',
            onPressed: widget.onToggleTheme,
            icon: Icon(
              dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
              color: PosTheme.mutedInkOf(context),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildRosetteBrandBadge() {
    final logoUrl = resolveMediaUrl(_serverCtrl.text.trim(), _tenantLogoUrl);
    if (logoUrl != null && _stepIndex > 1) {
      return Center(
        child: Container(
          width: 52,
          height: 52,
          padding: const EdgeInsets.all(6),
          decoration: BoxDecoration(
            color: PosTheme.accentFaint,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: PosTheme.accentSoft),
          ),
          child: Image.network(
            logoUrl,
            fit: BoxFit.contain,
            errorBuilder: (context, error, stackTrace) => _defaultRosetteIcon(),
          ),
        ),
      );
    }
    return Center(child: _defaultRosetteIcon());
  }

  Widget _defaultRosetteIcon() {
    return Container(
      width: 48,
      height: 48,
      decoration: BoxDecoration(
        gradient: PosTheme.brandGradient,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: PosTheme.accentViolet.withValues(alpha: 0.34),
            blurRadius: 16,
            offset: const Offset(0, 6),
          ),
        ],
      ),
      child: const Center(
        child: Text(
          'S',
          style: TextStyle(
            color: Colors.white,
            fontSize: 22,
            fontWeight: FontWeight.w900,
            letterSpacing: -0.5,
          ),
        ),
      ),
    );
  }

  Widget _buildActiveCardBody() {
    switch (_step) {
      case _AuthStep.signIn:
        return _buildSignInCard();
      case _AuthStep.register:
        return _buildRegisterCard();
      case _AuthStep.pairTerminal:
        return _buildPairTerminalCard();
      case _AuthStep.selectBranch:
        return _buildBranchSelectionCard();
      case _AuthStep.selectTerminal:
        return _buildTerminalSelectionCard();
      case _AuthStep.selectWorkspace:
        return _buildWorkspaceSelectionCard();
    }
  }

  InputDecoration _pillInputDecoration({
    required String hintText,
    required Color fillColor,
    required Color borderColor,
    IconData? prefixIcon,
    String? prefixText,
    String? suffixText,
    Widget? suffixIcon,
  }) {
    return InputDecoration(
      hintText: hintText,
      filled: true,
      fillColor: fillColor,
      prefixIcon: prefixIcon != null
          ? Icon(prefixIcon, size: 17, color: PosTheme.mutedInkOf(context))
          : null,
      prefixText: prefixText,
      suffixText: suffixText,
      suffixIcon: suffixIcon,
      counterText: '',
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: BorderSide(color: borderColor),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: BorderSide(color: borderColor),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: PosTheme.heroPurple, width: 1.6),
      ),
    );
  }

  Widget _buildServerStrip(bool dark) {
    if (!BrandConfig.allowServerSwitch) {
      return const SizedBox.shrink();
    }
    return InkWell(
      onTap: _openServerSetupDialog,
      borderRadius: BorderRadius.circular(14),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
        decoration: BoxDecoration(
          color: dark ? PosTheme.surfaceMutedDark : PosTheme.accentFaint,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: dark ? PosTheme.borderDark : const Color(0xFFE4DCFF),
          ),
        ),
        child: Row(
          children: [
            const Icon(Icons.cloud_done_outlined, size: 16, color: PosTheme.accentViolet),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'CONNECTED SERVER',
                    style: TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.6,
                      color: PosTheme.accentViolet,
                    ),
                  ),
                  Text(
                    _serverCtrl.text.trim(),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                ],
              ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                gradient: PosTheme.brandGradient,
                borderRadius: BorderRadius.circular(999),
              ),
              child: const Text(
                'Change',
                style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildDevOtpChip(String code, VoidCallback onTapFill) {
    if (!kDebugMode) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: InkWell(
        onTap: onTapFill,
        borderRadius: BorderRadius.circular(999),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
          decoration: BoxDecoration(
            color: PosTheme.amberBgOf(context),
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: PosTheme.amberBorderOf(context)),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.developer_mode_rounded, size: 14, color: PosTheme.amber),
              const SizedBox(width: 6),
              Text(
                'Dev OTP: $code · Tap to fill',
                style: const TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: PosTheme.amber,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildStatusBanners() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_notice != null) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            decoration: BoxDecoration(
              color: PosTheme.emeraldBgOf(context),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: PosTheme.emeraldBorderOf(context)),
            ),
            child: Row(
              children: [
                const Icon(Icons.check_circle_outline_rounded, size: 15, color: PosTheme.emerald),
                const SizedBox(width: 7),
                Expanded(
                  child: Text(
                    _notice!,
                    style: const TextStyle(color: PosTheme.emerald, fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
          ),
        ],
        if (_error != null) ...[
          const SizedBox(height: 12),
          PosErrorBanner(message: _error!),
        ],
      ],
    );
  }

  Widget _buildPrimaryGradientButton({
    required String label,
    required VoidCallback? onPressed,
    bool loading = false,
  }) {
    return SizedBox(
      height: 46,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: PosTheme.heroGradient,
          borderRadius: BorderRadius.circular(999),
          boxShadow: [
            BoxShadow(
              color: PosTheme.heroPurple.withValues(alpha: 0.30),
              blurRadius: 16,
              offset: const Offset(0, 6),
            ),
          ],
        ),
        child: ElevatedButton(
          onPressed: onPressed,
          style: ElevatedButton.styleFrom(
            backgroundColor: Colors.transparent,
            shadowColor: Colors.transparent,
            shape: const StadiumBorder(),
          ),
          child: loading
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                )
              : Text(
                  label,
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700, color: Colors.white),
                ),
        ),
      ),
    );
  }

  // ==================== STEP 1: SIGN IN (EMAIL/PASSWORD + MOBILE OTP) ====================

  Widget _buildSignInCard() {
    final dark = PosTheme.isDark(context);
    final pillFill = dark ? PosTheme.surfaceMutedDark : const Color(0xFFF6F7FB);
    final pillBorder = dark ? PosTheme.borderDark : const Color(0xFFE5E7EB);
    final showEmailTab = _allowEmailPassword;
    final showPhoneTab = _allowPhoneOtp;
    final showMethodToggle = showEmailTab && showPhoneTab;
    final effectiveMethod = showEmailTab && showPhoneTab
        ? _signInMethod
        : (showPhoneTab ? _SignInMethod.mobileOtp : _SignInMethod.emailPassword);

    return Column(
      key: const ValueKey('step-signin'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        _buildRosetteBrandBadge(),
        const SizedBox(height: 16),
        Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Expanded(
              child: Text(
                'Sign In',
                style: TextStyle(
                  fontSize: 23,
                  fontWeight: FontWeight.w800,
                  letterSpacing: -0.5,
                  color: PosTheme.inkOf(context),
                ),
              ),
            ),
            if (_allowRegistration)
              TextButton.icon(
                key: const ValueKey('pos-auth-register-tab'),
                onPressed: _busy
                    ? null
                    : () => setState(() {
                          _step = _AuthStep.register;
                          _error = null;
                          _notice = null;
                        }),
                icon: const Icon(Icons.storefront_outlined, size: 15, color: PosTheme.accentViolet),
                label: const Text(
                  'Register',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: PosTheme.accentViolet,
                  ),
                ),
                style: TextButton.styleFrom(
                  backgroundColor: dark ? PosTheme.accentViolet.withValues(alpha: 0.16) : PosTheme.accentFaint,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  shape: const StadiumBorder(),
                ),
              ),
          ],
        ),
        const SizedBox(height: 4),
        Text(
          'Access your retail POS and manage everything from one place.',
          style: TextStyle(fontSize: 13, color: PosTheme.mutedInkOf(context), height: 1.4),
        ),
        const SizedBox(height: 16),

        // Soft lavender server info strip
        _buildServerStrip(dark),
        const SizedBox(height: 16),

        // Clean segmented toggle: Email / Password | Mobile OTP (shown only when both are enabled)
        if (showMethodToggle) ...[
          Container(
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(
              color: dark ? PosTheme.surfaceMutedDark : const Color(0xFFF1EFFB),
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: dark ? PosTheme.borderDark : const Color(0xFFE4DCFF)),
            ),
            child: Row(
              children: [
                _signInMethodTab(
                  label: 'Email / Password',
                  icon: Icons.mail_outline_rounded,
                  selected: effectiveMethod == _SignInMethod.emailPassword,
                  onTap: () => setState(() {
                    _signInMethod = _SignInMethod.emailPassword;
                    _error = null;
                    _notice = null;
                  }),
                ),
                _signInMethodTab(
                  label: 'Mobile OTP',
                  icon: Icons.smartphone_rounded,
                  selected: effectiveMethod == _SignInMethod.mobileOtp,
                  onTap: () => setState(() {
                    _signInMethod = _SignInMethod.mobileOtp;
                    _error = null;
                    _notice = null;
                  }),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
        ],

        if (!showEmailTab && !showPhoneTab) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: dark ? PosTheme.surfaceMutedDark : PosTheme.accentFaint,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: dark ? PosTheme.borderDark : const Color(0xFFE4DCFF),
              ),
            ),
            child: Text(
              'Direct password and mobile OTP sign-in are turned off by platform administration. Use Pair Terminal below.',
              style: TextStyle(
                fontSize: 12.2,
                color: PosTheme.mutedInkOf(context),
                height: 1.4,
              ),
            ),
          ),
        ] else if (effectiveMethod == _SignInMethod.emailPassword) ...[
          Text(
            'Email or Phone',
            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _identifierCtrl,
            keyboardType: TextInputType.emailAddress,
            textInputAction: TextInputAction.next,
            decoration: _pillInputDecoration(
              hintText: 'you@company.com',
              fillColor: pillFill,
              borderColor: pillBorder,
              prefixIcon: Icons.alternate_email_rounded,
            ),
          ),
          const SizedBox(height: 14),

          Text(
            'Password',
            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _passwordCtrl,
            obscureText: _obscurePassword,
            textInputAction: TextInputAction.done,
            onSubmitted: (_) => _handleSignIn(),
            decoration: _pillInputDecoration(
              hintText: 'Enter your password',
              fillColor: pillFill,
              borderColor: pillBorder,
              prefixIcon: Icons.password_rounded,
              suffixIcon: TextButton(
                onPressed: () => setState(() => _obscurePassword = !_obscurePassword),
                child: Text(
                  _obscurePassword ? 'Show' : 'Hide',
                  style: const TextStyle(
                    color: PosTheme.heroPurple,
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ),
          ),
        ] else ...[
          Text(
            'Mobile Number',
            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _otpPhoneCtrl,
            enabled: !_loginOtpSent,
            keyboardType: TextInputType.phone,
            maxLength: 10,
            inputFormatters: [
              FilteringTextInputFormatter.digitsOnly,
              LengthLimitingTextInputFormatter(10),
            ],
            textInputAction: _loginOtpSent ? TextInputAction.next : TextInputAction.done,
            onSubmitted: (_) {
              if (!_loginOtpSent) _handleSendLoginOtp();
            },
            decoration: _pillInputDecoration(
              hintText: '9876543210',
              fillColor: pillFill,
              borderColor: pillBorder,
              prefixIcon: Icons.phone_android_rounded,
              prefixText: '+91 ',
            ),
          ),
          if (_loginOtpSent) ...[
            const SizedBox(height: 12),
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 10,
              runSpacing: 4,
              children: [
                Text(
                  '6-Digit OTP',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
                ),
                Wrap(
                  spacing: 10,
                  children: [
                    InkWell(
                      onTap: _busy
                          ? null
                          : () => setState(() {
                                _loginOtpSent = false;
                                _otpCodeCtrl.clear();
                                _loginDevOtp = null;
                                _error = null;
                                _notice = null;
                              }),
                      child: const Text(
                        'Change number',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.heroPurple,
                        ),
                      ),
                    ),
                    InkWell(
                      onTap: _busy ? null : _handleSendLoginOtp,
                      child: const Text(
                        'Resend OTP',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: PosTheme.accentViolet,
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 6),
            TextField(
              controller: _otpCodeCtrl,
              autofocus: true,
              keyboardType: TextInputType.number,
              maxLength: 6,
              inputFormatters: [
                FilteringTextInputFormatter.digitsOnly,
                LengthLimitingTextInputFormatter(6),
              ],
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _handleVerifyLoginOtp(),
              decoration: _pillInputDecoration(
                hintText: 'Enter 6-digit OTP',
                fillColor: pillFill,
                borderColor: pillBorder,
                prefixIcon: Icons.lock_clock_outlined,
              ),
            ),
            if (kDebugMode && _loginDevOtp != null)
              Align(
                alignment: Alignment.centerLeft,
                child: _buildDevOtpChip(_loginDevOtp!, () {
                  setState(() => _otpCodeCtrl.text = _loginDevOtp!);
                }),
              ),
          ],
        ],

        _buildStatusBanners(),
        const SizedBox(height: 18),

        // Full-width purple pill primary submit button
        if (showEmailTab || showPhoneTab) ...[
          if (effectiveMethod == _SignInMethod.emailPassword)
            _buildPrimaryGradientButton(
              label: 'Sign In',
              loading: _busy,
              onPressed: _busy ? null : _handleSignIn,
            )
          else
            _buildPrimaryGradientButton(
              label: _loginOtpSent ? 'Verify & Sign In' : 'Send OTP',
              loading: _busy,
              onPressed: _busy
                  ? null
                  : (_loginOtpSent ? _handleVerifyLoginOtp : _handleSendLoginOtp),
            ),
          const SizedBox(height: 12),
        ],

        // Dual bottom pill buttons (Pair Terminal + Server Setup)
        Row(
          children: [
            Expanded(
              child: SizedBox(
                height: 44,
                child: ElevatedButton.icon(
                  onPressed: _busy ? null : _startPairing,
                  icon: const Icon(Icons.qr_code_2_rounded, size: 17),
                  label: const Text('Pair Terminal', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: PosTheme.emerald,
                    foregroundColor: Colors.white,
                    shape: const StadiumBorder(),
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                  ),
                ),
              ),
            ),
            if (BrandConfig.allowServerSwitch) ...[
              const SizedBox(width: 10),
              Expanded(
                child: SizedBox(
                  height: 44,
                  child: ElevatedButton.icon(
                    onPressed: _busy ? null : _openServerSetupDialog,
                    icon: const Icon(Icons.tune_rounded, size: 17),
                    label: const Text('Server Setup', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: PosTheme.orangeBright,
                      foregroundColor: Colors.white,
                      shape: const StadiumBorder(),
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),

        if (_allowRegistration) ...[
          const SizedBox(height: 14),
          Divider(height: 1, color: PosTheme.borderOf(context)),
          const SizedBox(height: 10),
          Wrap(
            alignment: WrapAlignment.center,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 4,
            runSpacing: 4,
            children: [
              Text(
                'New store?',
                style: TextStyle(fontSize: 12.5, color: PosTheme.mutedInkOf(context)),
              ),
              InkWell(
                key: const ValueKey('pos-auth-create-account-link'),
                onTap: _busy
                    ? null
                    : () => setState(() {
                          _step = _AuthStep.register;
                          _error = null;
                          _notice = null;
                        }),
                borderRadius: BorderRadius.circular(8),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                  child: Text(
                    'Create Store Account',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w800,
                      color: PosTheme.accentViolet,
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

  Widget _signInMethodTab({
    required String label,
    required IconData icon,
    required bool selected,
    required VoidCallback onTap,
  }) {
    final dark = PosTheme.isDark(context);
    return Expanded(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 10),
          decoration: BoxDecoration(
            color: selected
                ? (dark ? PosTheme.surfaceDark : Colors.white)
                : Colors.transparent,
            borderRadius: BorderRadius.circular(999),
            boxShadow: selected
                ? [
                    BoxShadow(
                      color: PosTheme.heroPurple.withValues(alpha: dark ? 0.22 : 0.10),
                      blurRadius: 10,
                      offset: const Offset(0, 2),
                    ),
                  ]
                : null,
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(
                icon,
                size: 14,
                color: selected ? PosTheme.accentViolet : PosTheme.mutedInkOf(context),
              ),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                    color: selected ? PosTheme.accentViolet : PosTheme.mutedInkOf(context),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // ==================== STEP 1A: CREATE STORE ACCOUNT / REGISTER ====================

  Widget _buildRegisterCard() {
    final dark = PosTheme.isDark(context);
    final pillFill = dark ? PosTheme.surfaceMutedDark : const Color(0xFFF6F7FB);
    final pillBorder = dark ? PosTheme.borderDark : const Color(0xFFE5E7EB);
    final phoneDigits = _digitsOnly(_regPhoneCtrl.text);

    return Column(
      key: const ValueKey('step-register'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            _defaultRosetteIcon(),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Create Store Account',
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      letterSpacing: -0.4,
                      color: PosTheme.inkOf(context),
                    ),
                  ),
                  Text(
                    'Set up your retail POS workspace & catalog.',
                    style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        _buildServerStrip(dark),
        const SizedBox(height: 14),

        // Business / Store Name
        Text(
          'Business / Store Name *',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 5),
        TextField(
          key: const ValueKey('reg-business-name'),
          controller: _regBusinessCtrl,
          textInputAction: TextInputAction.next,
          onChanged: (val) {
            if (!_regSlugManuallyEdited) {
              _regSlugCtrl.text = _slugify(val);
            }
          },
          decoration: _pillInputDecoration(
            hintText: 'e.g. Apex Hypermarket',
            fillColor: pillFill,
            borderColor: pillBorder,
            prefixIcon: Icons.storefront_outlined,
          ),
        ),
        const SizedBox(height: 11),

        // Store URL Slug (auto-generated, editable)
        Text(
          'Store URL Slug',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 5),
        TextField(
          key: const ValueKey('reg-slug'),
          controller: _regSlugCtrl,
          textInputAction: TextInputAction.next,
          style: const TextStyle(fontFamily: 'monospace', fontSize: 13),
          inputFormatters: [
            FilteringTextInputFormatter.allow(RegExp(r'[a-zA-Z0-9-]')),
            LengthLimitingTextInputFormatter(40),
          ],
          onChanged: (val) {
            final lower = val.toLowerCase();
            if (lower != val) {
              _regSlugCtrl.value = TextEditingValue(
                text: lower,
                selection: TextSelection.collapsed(offset: lower.length),
              );
            }
            _regSlugManuallyEdited = lower.isNotEmpty;
          },
          decoration: _pillInputDecoration(
            hintText: 'apex-hypermarket',
            fillColor: pillFill,
            borderColor: pillBorder,
            prefixIcon: Icons.language_rounded,
            suffixText: '.${BrandConfig.storefrontDomain}',
          ),
        ),
        const SizedBox(height: 11),

        // Owner Full Name & Email Address
        Text(
          'Owner Full Name *',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 5),
        TextField(
          key: const ValueKey('reg-owner-name'),
          controller: _regOwnerCtrl,
          textInputAction: TextInputAction.next,
          decoration: _pillInputDecoration(
            hintText: 'e.g. Ananya Shah',
            fillColor: pillFill,
            borderColor: pillBorder,
            prefixIcon: Icons.person_outline_rounded,
          ),
        ),
        const SizedBox(height: 11),

        Text(
          'Email Address *',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 5),
        TextField(
          key: const ValueKey('reg-email'),
          controller: _regEmailCtrl,
          keyboardType: TextInputType.emailAddress,
          textInputAction: TextInputAction.next,
          decoration: _pillInputDecoration(
            hintText: 'owner@store.com',
            fillColor: pillFill,
            borderColor: pillBorder,
            prefixIcon: Icons.mail_outline_rounded,
          ),
        ),
        const SizedBox(height: 11),

        // Mobile Number (optional) + Optional Verify via OTP (hidden when phone_otp == false)
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 8,
          runSpacing: 4,
          children: [
            Text(
              'Mobile Number (Optional)',
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
            ),
            if (_allowPhoneOtp)
              if (_regOtpVerified)
                const Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.verified_rounded, size: 14, color: PosTheme.emerald),
                    SizedBox(width: 4),
                    Text(
                      'Verified',
                      style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: PosTheme.emerald),
                    ),
                  ],
                )
              else
                InkWell(
                  key: const ValueKey('reg-verify-otp-link'),
                  onTap: (_regOtpSending || phoneDigits.length != 10) ? null : _handleSendRegOtp,
                  child: Text(
                    _regOtpSending
                        ? 'Sending OTP...'
                        : (_regOtpSent ? 'Resend OTP' : 'Verify via OTP'),
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: phoneDigits.length == 10
                          ? PosTheme.accentViolet
                          : PosTheme.mutedInkOf(context),
                    ),
                  ),
                ),
          ],
        ),
        const SizedBox(height: 5),
        TextField(
          key: const ValueKey('reg-phone'),
          controller: _regPhoneCtrl,
          keyboardType: TextInputType.phone,
          maxLength: 10,
          inputFormatters: [
            FilteringTextInputFormatter.digitsOnly,
            LengthLimitingTextInputFormatter(10),
          ],
          onChanged: (_) => setState(() {
            if (_regOtpSent || _regOtpVerified) {
              _regOtpSent = false;
              _regOtpVerified = false;
              _regDevOtp = null;
              _regOtpCtrl.clear();
            }
          }),
          decoration: _pillInputDecoration(
            hintText: '9876543210',
            fillColor: pillFill,
            borderColor: pillBorder,
            prefixIcon: Icons.phone_android_rounded,
            prefixText: '+91 ',
          ),
        ),
        if (_allowPhoneOtp && _regOtpSent && !_regOtpVerified) ...[
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: TextField(
                  key: const ValueKey('reg-otp'),
                  controller: _regOtpCtrl,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  inputFormatters: [
                    FilteringTextInputFormatter.digitsOnly,
                    LengthLimitingTextInputFormatter(6),
                  ],
                  decoration: _pillInputDecoration(
                    hintText: '6-digit OTP',
                    fillColor: pillFill,
                    borderColor: pillBorder,
                    prefixIcon: Icons.pin_outlined,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                height: 46,
                child: ElevatedButton(
                  onPressed: _regOtpVerifying ? null : _handleVerifyRegOtp,
                  child: Text(_regOtpVerifying ? '...' : 'Verify'),
                ),
              ),
            ],
          ),
          if (kDebugMode && _regDevOtp != null)
            Align(
              alignment: Alignment.centerLeft,
              child: _buildDevOtpChip(_regDevOtp!, () {
                setState(() => _regOtpCtrl.text = _regDevOtp!);
              }),
            ),
        ],
        const SizedBox(height: 11),

        // Password (min 8 chars, show/hide toggle)
        Text(
          'Password *',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 5),
        TextField(
          key: const ValueKey('reg-password'),
          controller: _regPasswordCtrl,
          obscureText: _obscureRegPassword,
          textInputAction: TextInputAction.next,
          decoration: _pillInputDecoration(
            hintText: 'Min 8 characters',
            fillColor: pillFill,
            borderColor: pillBorder,
            prefixIcon: Icons.lock_outline_rounded,
            suffixIcon: TextButton(
              onPressed: () => setState(() => _obscureRegPassword = !_obscureRegPassword),
              child: Text(
                _obscureRegPassword ? 'Show' : 'Hide',
                style: const TextStyle(
                  color: PosTheme.heroPurple,
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 11),

        // Store Category / Sector Dropdown
        Text(
          'Store Category / Sector',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 5),
        DropdownButtonFormField<String>(
          key: const ValueKey('reg-sector'),
          initialValue: _regStoreType,
          isExpanded: true,
          dropdownColor: PosTheme.surfaceOf(context),
          borderRadius: BorderRadius.circular(14),
          decoration: _pillInputDecoration(
            hintText: 'Select store category',
            fillColor: pillFill,
            borderColor: pillBorder,
            prefixIcon: Icons.category_outlined,
          ),
          items: _kStoreSectors
              .map((s) => DropdownMenuItem<String>(value: s, child: Text(s, style: const TextStyle(fontSize: 13))))
              .toList(),
          onChanged: (v) {
            if (v != null) setState(() => _regStoreType = v);
          },
        ),
        const SizedBox(height: 12),

        // Load Demo Products Toggle (Default ON)
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: dark ? PosTheme.surfaceMutedDark : PosTheme.accentFaint,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: dark ? PosTheme.borderDark : const Color(0xFFE4DCFF),
            ),
          ),
          child: Row(
            children: [
              const Icon(Icons.bolt_rounded, size: 18, color: PosTheme.accentViolet),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Load Demo Products so I can test POS immediately',
                      style: TextStyle(
                        fontSize: 12.2,
                        fontWeight: FontWeight.w700,
                        color: PosTheme.inkOf(context),
                      ),
                    ),
                    Text(
                      'Turn off to start with an empty catalog and add your own items.',
                      style: TextStyle(fontSize: 11, color: PosTheme.mutedInkOf(context)),
                    ),
                  ],
                ),
              ),
              Switch(
                key: const ValueKey('reg-seed-demo-switch'),
                value: _regSeedDemo,
                activeThumbColor: PosTheme.accentViolet,
                onChanged: (v) => setState(() => _regSeedDemo = v),
              ),
            ],
          ),
        ),

        if (_requireEmailVerification || _requireAdminApproval) ...[
          const SizedBox(height: 12),
          Container(
            key: const ValueKey('reg-approval-policy-banner'),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            decoration: BoxDecoration(
              color: PosTheme.amberBgOf(context),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: PosTheme.amberBorderOf(context)),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Padding(
                  padding: EdgeInsets.only(top: 1),
                  child: Icon(Icons.info_outline_rounded, size: 15, color: PosTheme.amber),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    _requireEmailVerification && _requireAdminApproval
                        ? 'New store accounts require email confirmation and platform admin approval before signing in.'
                        : (_requireEmailVerification
                            ? 'New store accounts require email confirmation before signing in.'
                            : 'New store accounts require platform admin approval before signing in.'),
                    style: const TextStyle(
                      color: PosTheme.amber,
                      fontSize: 11.8,
                      fontWeight: FontWeight.w600,
                      height: 1.35,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],

        _buildStatusBanners(),
        const SizedBox(height: 16),

        _buildPrimaryGradientButton(
          label: 'Create Store Account',
          loading: _busy,
          onPressed: _busy ? null : _handleRegister,
        ),

        const SizedBox(height: 12),
        Wrap(
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 4,
          runSpacing: 4,
          children: [
            Text(
              'Already have an account?',
              style: TextStyle(fontSize: 12.5, color: PosTheme.mutedInkOf(context)),
            ),
            InkWell(
              onTap: _busy
                  ? null
                  : () => setState(() {
                        _step = _AuthStep.signIn;
                        _error = null;
                        _notice = null;
                      }),
              borderRadius: BorderRadius.circular(8),
              child: const Padding(
                padding: EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                child: Text(
                  'Sign In',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.accentViolet,
                  ),
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }

  // ==================== STEP 1B: PAIR TERMINAL ====================

  Widget _buildPairTerminalCard() {
    final mm = (_pairSecondsLeft ~/ 60).toString().padLeft(2, '0');
    final ss = (_pairSecondsLeft % 60).toString().padLeft(2, '0');

    return Column(
      key: const ValueKey('step-pair'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        _buildRosetteBrandBadge(),
        const SizedBox(height: 16),
        Text(
          'Pair POS Terminal',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 6),
        Text(
          'Open Store Console → Devices & Terminals → Pair Terminal and enter this 6-digit code:',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 12.5, color: PosTheme.mutedInkOf(context), height: 1.4),
        ),
        const SizedBox(height: 20),
        Container(
          padding: const EdgeInsets.symmetric(vertical: 22, horizontal: 16),
          decoration: BoxDecoration(
            color: PosTheme.accentFaint,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: PosTheme.accentSoft, width: 1.5),
          ),
          child: _busy
              ? const Center(child: CircularProgressIndicator())
              : Column(
                  children: [
                    Text(
                      _pairCodeDisplay ?? '--- ---',
                      style: const TextStyle(
                        fontSize: 34,
                        fontWeight: FontWeight.w900,
                        letterSpacing: 6,
                        color: PosTheme.heroPurpleDeep,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Listening for pairing · expires in $mm:$ss',
                      style: const TextStyle(fontSize: 12, color: PosTheme.accentViolet, fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
        ),
        if (_error != null) ...[
          const SizedBox(height: 10),
          Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: PosTheme.rose, fontSize: 12)),
        ],
        const SizedBox(height: 18),
        Row(
          children: [
            Expanded(
              child: OutlinedButton(
                onPressed: () {
                  _stopPairingTimers();
                  setState(() {
                    _step = _AuthStep.signIn;
                    _error = null;
                  });
                },
                style: OutlinedButton.styleFrom(shape: const StadiumBorder()),
                child: const Text('Back to Sign In'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: ElevatedButton.icon(
                onPressed: _busy ? null : _startPairing,
                icon: const Icon(Icons.refresh_rounded, size: 16),
                label: const Text('New Code'),
                style: ElevatedButton.styleFrom(shape: const StadiumBorder()),
              ),
            ),
          ],
        ),
      ],
    );
  }

  // ==================== STEP 2: BRANCH SELECTION ====================

  Widget _buildBranchSelectionCard() {
    return Column(
      key: const ValueKey('step-branch'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        _buildRosetteBrandBadge(),
        const SizedBox(height: 16),
        Text(
          'Select Store Branch',
          style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 4),
        Text(
          'Choose the retail branch for your POS counter session.',
          style: TextStyle(fontSize: 12.5, color: PosTheme.mutedInkOf(context)),
        ),
        const SizedBox(height: 18),
        if (_busy)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 28),
            child: Center(child: CircularProgressIndicator()),
          )
        else
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 320),
            child: ListView.separated(
              shrinkWrap: true,
              itemCount: _branches.length,
              separatorBuilder: (_, _) => const SizedBox(height: 10),
              itemBuilder: (ctx, i) {
                final b = _branches[i];
                final subtitle = [
                  if (b.city != null && b.city!.isNotEmpty) b.city!,
                  if (b.gstin != null && b.gstin!.isNotEmpty) 'GSTIN ${b.gstin}',
                ].join(' · ');
                return InkWell(
                  onTap: () => _selectBranch(b),
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: PosTheme.mutedSurfaceOf(ctx),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: PosTheme.borderOf(ctx)),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 42,
                          height: 42,
                          decoration: BoxDecoration(
                            color: PosTheme.skyBgOf(ctx),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: const Icon(Icons.storefront_rounded, color: PosTheme.sky, size: 20),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Flexible(
                                    child: Text(
                                      b.name,
                                      style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w700,
                                        color: PosTheme.inkOf(ctx),
                                      ),
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                    decoration: BoxDecoration(
                                      color: PosTheme.accentSoft,
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                    child: Text(
                                      b.code,
                                      style: const TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w700,
                                        color: PosTheme.accentViolet,
                                      ),
                                    ),
                                  ),
                                  if (b.isWarehouse) ...[
                                    const SizedBox(width: 6),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: PosTheme.amberBgOf(ctx),
                                        borderRadius: BorderRadius.circular(6),
                                        border: Border.all(color: PosTheme.amberBorderOf(ctx)),
                                      ),
                                      child: const Text(
                                        'WAREHOUSE',
                                        style: TextStyle(
                                          fontSize: 9.5,
                                          fontWeight: FontWeight.w800,
                                          color: PosTheme.amber,
                                        ),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                              if (subtitle.isNotEmpty)
                                Padding(
                                  padding: const EdgeInsets.only(top: 2),
                                  child: Text(
                                    subtitle,
                                    style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(ctx)),
                                  ),
                                ),
                            ],
                          ),
                        ),
                        Icon(Icons.arrow_forward_ios_rounded, size: 14, color: PosTheme.mutedInkOf(ctx)),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        const SizedBox(height: 14),
        TextButton.icon(
          onPressed: () {
            if (widget.onSignOut != null) {
              widget.onSignOut!();
            } else {
              setState(() {
                _step = _AuthStep.signIn;
                _token = null;
              });
            }
          },
          icon: const Icon(Icons.arrow_back_rounded, size: 16),
          label: const Text('Use a different account'),
        ),
      ],
    );
  }

  // ==================== STEP 3: TERMINAL SELECTION ====================

  Widget _buildTerminalSelectionCard() {
    return Column(
      key: const ValueKey('step-terminal'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        _buildRosetteBrandBadge(),
        const SizedBox(height: 16),
        Text(
          'Select POS Terminal',
          style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
        ),
        const SizedBox(height: 4),
        Text(
          'Configured counters for ${_selectedBranch?.name ?? 'this branch'}.',
          style: TextStyle(fontSize: 12.5, color: PosTheme.mutedInkOf(context)),
        ),
        const SizedBox(height: 16),
        ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 300),
          child: ListView.separated(
            shrinkWrap: true,
            itemCount: _terminals.length,
            separatorBuilder: (_, _) => const SizedBox(height: 10),
            itemBuilder: (ctx, i) {
              final t = _terminals[i];
              return InkWell(
                onTap: () => _selectTerminal(t),
                borderRadius: BorderRadius.circular(16),
                child: Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: PosTheme.mutedSurfaceOf(ctx),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: PosTheme.borderOf(ctx)),
                  ),
                  child: Row(
                    children: [
                      Container(
                        width: 42,
                        height: 42,
                        decoration: BoxDecoration(
                          gradient: PosTheme.brandGradient,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Center(
                          child: Text(
                            t.code,
                            style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13),
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              t.name,
                              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: PosTheme.inkOf(ctx)),
                            ),
                            const SizedBox(height: 2),
                            Row(
                              children: [
                                if (t.isPaired)
                                  Container(
                                    margin: const EdgeInsets.only(right: 6),
                                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                    decoration: BoxDecoration(
                                      color: PosTheme.emeraldBgOf(ctx),
                                      borderRadius: BorderRadius.circular(999),
                                    ),
                                    child: const Text(
                                      'Paired',
                                      style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: PosTheme.emerald),
                                    ),
                                  ),
                                if (t.hasPin)
                                  const Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(Icons.lock_outline_rounded, size: 12, color: PosTheme.amber),
                                      SizedBox(width: 3),
                                      Text(
                                        'PIN protected',
                                        style: TextStyle(fontSize: 11, color: PosTheme.amber, fontWeight: FontWeight.w600),
                                      ),
                                    ],
                                  )
                                else
                                  Text(
                                    t.deviceName ?? 'Ready to operate',
                                    style: TextStyle(fontSize: 11.5, color: PosTheme.mutedInkOf(ctx)),
                                  ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      Icon(Icons.arrow_forward_ios_rounded, size: 14, color: PosTheme.mutedInkOf(ctx)),
                    ],
                  ),
                ),
              );
            },
          ),
        ),
        const SizedBox(height: 14),
        Row(
          children: [
            TextButton.icon(
              onPressed: () => setState(() => _step = _AuthStep.selectBranch),
              icon: const Icon(Icons.arrow_back_rounded, size: 16),
              label: const Text('Change branch'),
            ),
            const Spacer(),
            TextButton(
              onPressed: () => setState(() {
                _selectedTerminal = null;
                _step = _AuthStep.selectWorkspace;
              }),
              child: const Text('Skip terminal →'),
            ),
          ],
        ),
      ],
    );
  }

  // ==================== STEP 4: RBAC WORKSPACE SELECTION ====================

  Widget _buildWorkspaceSelectionCard() {
    final user = _user;
    final isWarehouse = _selectedBranch?.isWarehouse ?? false;
    final rawOptions = user != null
        ? allowedWorkspacesFor(
            user,
            store: _selectedBranch,
            businessFeatures: _businessFeatures,
          )
        : const <PosWorkspaceOption>[];
    final options = List<PosWorkspaceOption>.of(rawOptions);
    if (user != null &&
        isDarkStoreOrWarehouseStaff(user, store: _selectedBranch) &&
        options.length > 1) {
      options.sort((a, b) {
        if (a.kind == PosWorkspaceKind.storeDisplay) return -1;
        if (b.kind == PosWorkspaceKind.storeDisplay) return 1;
        return 0;
      });
    }

    return Column(
      key: const ValueKey('step-workspace'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            _defaultRosetteIcon(),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Select Workspace',
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: PosTheme.inkOf(context)),
                  ),
                  Text(
                    '${user?.name ?? 'Staff'} · ${(user?.role ?? 'staff').toUpperCase()} · ${options.length} enabled',
                    style: TextStyle(fontSize: 12, color: PosTheme.mutedInkOf(context)),
                  ),
                ],
              ),
            ),
          ],
        ),
        if (isWarehouse && options.isNotEmpty) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: PosTheme.amberBgOf(context),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: PosTheme.amberBorderOf(context)),
            ),
            child: const Row(
              children: [
                Icon(Icons.warehouse_outlined, size: 16, color: PosTheme.amber),
                SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Warehouse location · Retail counter billing disabled',
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: PosTheme.amber,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: 16),
        if (options.isEmpty)
          Container(
            key: const ValueKey('no-pos-workspaces-card'),
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: PosTheme.mutedSurfaceOf(context),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: PosTheme.borderOf(context)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    color: PosTheme.amberBgOf(context),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: PosTheme.amberBorderOf(context)),
                  ),
                  child: const Icon(
                    Icons.lock_person_outlined,
                    color: PosTheme.amber,
                    size: 24,
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  'No POS workspaces assigned to this role',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: PosTheme.inkOf(context),
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  'Your role (${(user?.role ?? 'staff').toUpperCase()}) does not have POS workspace permissions at ${_selectedBranch?.name ?? 'this location'}. Ask your store admin to grant access, or switch branch / sign in with another account.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 12,
                    height: 1.4,
                    color: PosTheme.mutedInkOf(context),
                  ),
                ),
              ],
            ),
          )
        else
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 370),
            child: ListView.separated(
              shrinkWrap: true,
              itemCount: options.length,
              separatorBuilder: (_, _) => const SizedBox(height: 10),
              itemBuilder: (ctx, i) {
                final opt = options[i];
                final (icon, color, bg) = _workspaceStyle(opt.kind);
                return InkWell(
                  onTap: () => _launchWorkspace(opt),
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: PosTheme.mutedSurfaceOf(ctx),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: PosTheme.borderOf(ctx)),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 44,
                          height: 44,
                          decoration: BoxDecoration(
                            color: bg,
                            borderRadius: BorderRadius.circular(13),
                          ),
                          child: Icon(icon, color: color, size: 22),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Flexible(
                                    child: Text(
                                      opt.title,
                                      style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w700,
                                        color: PosTheme.inkOf(ctx),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                    decoration: BoxDecoration(
                                      color: bg,
                                      borderRadius: BorderRadius.circular(999),
                                    ),
                                    child: Text(
                                      opt.badge,
                                      style: TextStyle(
                                        fontSize: 10,
                                        fontWeight: FontWeight.w700,
                                        color: color,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 3),
                              Text(
                                opt.subtitle,
                                style: TextStyle(
                                  fontSize: 11.5,
                                  color: PosTheme.mutedInkOf(ctx),
                                  height: 1.3,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 6),
                        Icon(Icons.arrow_forward_rounded, size: 17, color: color),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        const SizedBox(height: 14),
        Row(
          children: [
            if (_branches.length > 1)
              TextButton.icon(
                onPressed: () => setState(() => _step = _AuthStep.selectBranch),
                icon: const Icon(Icons.storefront_outlined, size: 15),
                label: const Text('Switch Branch', style: TextStyle(fontSize: 12)),
              ),
            if (_terminals.isNotEmpty)
              TextButton.icon(
                onPressed: () => setState(() => _step = _AuthStep.selectTerminal),
                icon: const Icon(Icons.desktop_windows_outlined, size: 15),
                label: const Text('Terminal', style: TextStyle(fontSize: 12)),
              ),
            const Spacer(),
            TextButton.icon(
              onPressed: () {
                if (widget.onSignOut != null) {
                  widget.onSignOut!();
                } else {
                  setState(() {
                    _step = _AuthStep.signIn;
                    _token = null;
                  });
                }
              },
              icon: const Icon(Icons.logout_rounded, size: 15, color: PosTheme.rose),
              label: const Text('Sign Out', style: TextStyle(fontSize: 12, color: PosTheme.rose)),
            ),
          ],
        ),
      ],
    );
  }

  (IconData, Color, Color) _workspaceStyle(PosWorkspaceKind kind) {
    final dark = PosTheme.isDark(context);
    switch (kind) {
      case PosWorkspaceKind.posCounter:
        return (Icons.point_of_sale_rounded, PosTheme.accentViolet, PosTheme.accentSoftOf(context));
      case PosWorkspaceKind.ordersFulfillment:
        return (Icons.receipt_long_rounded, PosTheme.sky, PosTheme.skyBgOf(context));
      case PosWorkspaceKind.storeDisplay:
        return (Icons.tv_rounded, PosTheme.emerald, PosTheme.emeraldBgOf(context));
      case PosWorkspaceKind.catalogProducts:
        return (Icons.inventory_2_rounded, PosTheme.amber, PosTheme.amberBgOf(context));
      case PosWorkspaceKind.inventory:
        return (Icons.warehouse_rounded, PosTheme.accent, PosTheme.accentFaintOf(context));
      case PosWorkspaceKind.posReports:
        return (Icons.bar_chart_rounded, PosTheme.rose, PosTheme.roseBgOf(context));
      case PosWorkspaceKind.hardwareDevices:
        return (
          Icons.print_rounded,
          const Color(0xFF0D9488),
          dark ? const Color(0xFF0A2E2B) : const Color(0xFFCCFBF1),
        );
    }
  }
}

class _ServerSetupDialog extends StatefulWidget {
  const _ServerSetupDialog({required this.initialUrl});

  final String initialUrl;

  @override
  State<_ServerSetupDialog> createState() => _ServerSetupDialogState();
}

class _ServerSetupDialogState extends State<_ServerSetupDialog> {
  late final TextEditingController _ctrl;
  String? _urlErr;

  @override
  void initState() {
    super.initState();
    _ctrl = TextEditingController(text: widget.initialUrl);
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return PosGradientModal(
      eyebrow: 'SERVER ENDPOINT',
      title: 'POS Server Connection',
      subtitle:
          'Point ${BrandConfig.appName} to your live production domain or local development backend.',
      icon: Icons.dns_outlined,
      maxWidth: 440,
      maxHeight: 410,
      onClose: () => Navigator.pop(context),
      body: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextField(
              controller: _ctrl,
              decoration: InputDecoration(
                labelText: 'Server Base URL',
                hintText: BrandConfig.defaultApiUrl,
                prefixIcon: const Icon(Icons.link_rounded),
              ),
            ),
            if (_urlErr != null) ...[
              const SizedBox(height: 8),
              Text(
                _urlErr!,
                style: const TextStyle(
                  color: PosTheme.rose,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              children: [
                if (kDebugMode)
                  ActionChip(
                    label: const Text(
                      'Localhost :8000',
                      style: TextStyle(fontSize: 11.5),
                    ),
                    onPressed: () {
                      _ctrl.text = 'http://localhost:8000';
                      setState(() => _urlErr = null);
                    },
                  ),
                ActionChip(
                  label: const Text(
                    'Default Server',
                    style: TextStyle(fontSize: 11.5),
                  ),
                  onPressed: () {
                    _ctrl.text = BrandConfig.defaultApiUrl;
                    setState(() => _urlErr = null);
                  },
                ),
              ],
            ),
          ],
        ),
      ),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          const SizedBox(width: 8),
          ElevatedButton(
            onPressed: () {
              final raw = _ctrl.text.trim();
              final validationErr = BrandConfig.validateServerUrl(raw);
              if (validationErr != null) {
                setState(() => _urlErr = validationErr);
                return;
              }
              Navigator.pop(context, BrandConfig.normalizeBaseUrl(raw));
            },
            child: const Text('Save Server'),
          ),
        ],
      ),
    );
  }
}
