import 'dart:async';
import 'package:flutter/material.dart';
import 'core/api_client.dart';
import 'core/driver_observability.dart';
import 'core/driver_push_service.dart';
import 'core/theme.dart';
import 'features/auth/driver_login_screen.dart';
import 'features/orders/order_execution_screen.dart';
import 'features/shell/driver_main_shell.dart';
import 'state/driver_state.dart';
import 'widgets/driver_toast.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  DriverObservability.installGlobalHandlers();
  unawaited(DriverPushService.instance.initialize());
  runApp(const DriverApp());
}

/// Root SelfX Delivery Partner Application.
/// Accepts optional [initialState] and [imagePickerHook] for clean dependency injection in tests.
class DriverApp extends StatefulWidget {
  const DriverApp({
    super.key,
    this.initialState,
    this.imagePickerHook,
    this.autoInitialize = true,
  });

  final DriverState? initialState;
  final PodImagePickerHook? imagePickerHook;
  final bool autoInitialize;

  @override
  State<DriverApp> createState() => _DriverAppState();
}

class _DriverAppState extends State<DriverApp> {
  final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();
  late final DriverState _state;
  late final bool _ownsState;
  bool _wasAuthenticated = false;

  @override
  void initState() {
    super.initState();
    _ownsState = widget.initialState == null;
    _state = widget.initialState ??
        DriverState(
          apiClient: DioDriverApiClient(),
        );
    _wasAuthenticated = _state.isAuthenticated;
    _state.authRouteListenable.addListener(_onAuthRouteChanged);
    if (widget.autoInitialize && !_state.initialized) {
      _state.initialize();
    }
  }

  void _onAuthRouteChanged() {
    final authed = _state.authRouteListenable.value.authenticated;
    if (_wasAuthenticated && !authed) {
      // Pop any pushed OrderExecutionScreen / FleetTripRunnerScreen routes on logout (F-18).
      _navigatorKey.currentState?.popUntil((route) => route.isFirst);
    }
    _wasAuthenticated = authed;
  }

  @override
  void dispose() {
    _state.authRouteListenable.removeListener(_onAuthRouteChanged);
    if (_ownsState) {
      _state.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Scope MaterialApp rebuilds strictly to themeMode changes (F-39).
    return ValueListenableBuilder<ThemeMode>(
      valueListenable: _state.themeModeListenable,
      builder: (context, themeMode, _) {
        return MaterialApp(
          navigatorKey: _navigatorKey,
          title: 'SelfX Driver',
          debugShowCheckedModeBanner: false,
          theme: DriverTheme.light(),
          darkTheme: DriverTheme.dark(),
          themeMode: themeMode,
          builder: (context, child) {
            return DriverToastHost(
              child: child ?? const SizedBox.shrink(),
            );
          },
          home: ValueListenableBuilder<DriverAuthRouteState>(
            valueListenable: _state.authRouteListenable,
            builder: (context, route, _) {
              if (!route.initialized) {
                return const _DriverBootSplash();
              }
              if (route.authenticated) {
                return DriverMainShell(
                  state: _state,
                  imagePickerHook: widget.imagePickerHook,
                );
              }
              return DriverLoginScreen(state: _state);
            },
          ),
        );
      },
    );
  }
}

class _DriverBootSplash extends StatelessWidget {
  const _DriverBootSplash();

  @override
  Widget build(BuildContext context) {
    final p = DriverPalette.of(context);
    return Scaffold(
      backgroundColor: p.canvas,
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 64,
              height: 64,
              decoration: BoxDecoration(
                color: DriverColors.brand,
                borderRadius: BorderRadius.circular(18),
              ),
              child: const Icon(
                Icons.two_wheeler_rounded,
                color: Colors.white,
                size: 34,
              ),
            ),
            const SizedBox(height: 16),
            Text(
              'SelfX Driver',
              style: Theme.of(context).textTheme.headlineMedium,
            ),
            const SizedBox(height: 12),
            const SizedBox(
              width: 24,
              height: 24,
              child: CircularProgressIndicator(
                strokeWidth: 2.5,
                color: DriverColors.brand,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
