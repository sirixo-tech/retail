import 'dart:async';
import 'dart:ui';
import 'package:flutter/material.dart';
import 'app/main_shell.dart';
import 'core/observability.dart';
import 'core/push_notification_service.dart';
import 'core/theme.dart';
import 'core/user_toast.dart';
import 'data/user_api_client.dart';
import 'features/auth/auth_screen.dart';
import 'features/splash/taza_splash_screen.dart';
import 'state/app_state.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();

  // Global crash & unhandled error reporting with automatic PII scrubbing (F-38).
  FlutterError.onError = (FlutterErrorDetails details) {
    FlutterError.presentError(details);
    unawaited(
      Observability.captureException(
        details.exception,
        stackTrace: details.stack,
        extra: {
          'source': 'flutter_error',
          if (details.library != null) 'library': details.library,
          if (details.context != null) 'context': details.context.toString(),
        },
      ),
    );
  };
  PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
    unawaited(
      Observability.captureException(
        error,
        stackTrace: stack,
        extra: const {'source': 'platform_dispatcher'},
      ),
    );
    return true;
  };

  unawaited(PushNotificationService.instance.initialize());
  final state = AppState(api: DioUserApiClient());
  runApp(SelfXShopApp(state: state));
}

/// Backwards-compatible alias for [SelfXShopApp].
typedef SelfXUserApp = SelfXShopApp;

class SelfXShopApp extends StatelessWidget {
  const SelfXShopApp({
    super.key,
    required this.state,
    this.splashDuration = const Duration(milliseconds: 1100),
  });

  final AppState state;
  final Duration splashDuration;

  @override
  Widget build(BuildContext context) {
    // Scope MaterialApp rebuilds strictly to ThemeMode changes instead of
    // listening to the entire AppState (F-39).
    return AppStateScope(
      state: state,
      child: ValueListenableBuilder<ThemeMode>(
        valueListenable: state.themeModeNotifier,
        builder: (context, themeMode, _) {
          return MaterialApp(
            title: 'SelfX Shop',
            debugShowCheckedModeBanner: false,
            theme: AppTheme.lightTheme(),
            darkTheme: AppTheme.darkTheme(),
            themeMode: themeMode,
            builder: (context, child) {
              return UserToastHost(
                child: child ?? const SizedBox.shrink(),
              );
            },
            home: _AppEntryRouter(
              state: state,
              minSplashDuration: splashDuration,
            ),
          );
        },
      ),
    );
  }
}

enum _EntryPhase { splash, auth, shell }

/// Single-Splash Entry Router:
/// - Displays [TazaSplashScreen] while `state.initialized == false` plus a brief
///   configurable [minSplashDuration] hold (`1100ms` default).
/// - Smoothly cross-fades straight into [AuthScreen] for first-time users
///   (`!isSignedIn && !isGuestMode`) or straight into [MainShell] for returning
///   signed-in / guest users — ZERO 3-page onboarding carousel!
/// - Only rebuilds when the entry phase transitions (never on cart/poll ticks).
class _AppEntryRouter extends StatefulWidget {
  const _AppEntryRouter({
    required this.state,
    required this.minSplashDuration,
  });

  final AppState state;
  final Duration minSplashDuration;

  @override
  State<_AppEntryRouter> createState() => _AppEntryRouterState();
}

class _AppEntryRouterState extends State<_AppEntryRouter> {
  Timer? _holdTimer;
  bool _minHoldElapsed = false;
  late _EntryPhase _phase;

  _EntryPhase _computePhase() {
    if (!widget.state.initialized || !_minHoldElapsed) {
      return _EntryPhase.splash;
    }
    if (!widget.state.isSignedIn && !widget.state.isGuestMode) {
      return _EntryPhase.auth;
    }
    return _EntryPhase.shell;
  }

  void _syncPhase() {
    final next = _computePhase();
    if (next != _phase && mounted) {
      setState(() => _phase = next);
    }
  }

  @override
  void initState() {
    super.initState();
    if (widget.minSplashDuration <= Duration.zero) {
      _minHoldElapsed = true;
    } else {
      _holdTimer = Timer(widget.minSplashDuration, () {
        _minHoldElapsed = true;
        _syncPhase();
      });
    }
    _phase = _computePhase();
    widget.state.addListener(_syncPhase);
  }

  @override
  void didUpdateWidget(covariant _AppEntryRouter oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state != widget.state) {
      oldWidget.state.removeListener(_syncPhase);
      widget.state.addListener(_syncPhase);
      _syncPhase();
    }
  }

  @override
  void dispose() {
    widget.state.removeListener(_syncPhase);
    _holdTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final Widget screen = switch (_phase) {
      _EntryPhase.splash => const TazaSplashScreen(key: ValueKey('entry_splash')),
      _EntryPhase.auth => const AuthScreen(key: ValueKey('entry_auth')),
      _EntryPhase.shell => const MainShell(key: ValueKey('entry_main_shell')),
    };

    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 300),
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      child: screen,
    );
  }
}
