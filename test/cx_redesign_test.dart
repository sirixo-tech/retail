import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:user_app/app/main_shell.dart';
import 'package:user_app/core/error_humanizer.dart';
import 'package:user_app/core/models.dart';
import 'package:user_app/core/theme.dart';
import 'package:user_app/core/user_toast.dart';
import 'package:user_app/features/auth/auth_screen.dart';
import 'package:user_app/features/auth/create_account_screen.dart';
import 'package:user_app/features/auth/email_sign_in_screen.dart';
import 'package:user_app/features/orders/live_tracking_screen.dart';
import 'package:user_app/features/profile/profile_screen.dart';
import 'package:user_app/state/app_state.dart';
import 'user_app_test.dart';

Widget _wrapTestApp(AppState state, Widget home) {
  return AppStateScope(
    state: state,
    child: AnimatedBuilder(
      animation: Listenable.merge([
        state.themeModeNotifier,
        state.appearanceNotifier,
      ]),
      builder: (_, _) => MaterialApp(
        theme: AppTheme.lightTheme(fontPreset: state.activeFontPreset),
        darkTheme: AppTheme.darkTheme(fontPreset: state.activeFontPreset),
        themeMode: state.themeMode,
        home: home,
      ),
    ),
  );
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    UserToast.clearAll();
    AppTheme.applyFontPreset('inter');
  });

  group('F3 — Appearance, Liquid Glass & Dynamic Typography (Q1)', () {
    test('defaults to Classic + Inter + allowUserOverride=true and parses server appearance', () {
      const defaults = AppAppearanceConfig();
      expect(defaults.uiStyle, 'classic');
      expect(defaults.isLiquidGlass, isFalse);
      expect(defaults.fontPreset, 'inter');
      expect(defaults.allowUserOverride, isTrue);

      final parsed = AppAppearanceConfig.fromJson({
        'ui_style': 'liquid_glass',
        'font_preset': 'plus_jakarta',
        'allow_user_override': false,
      });
      expect(parsed.uiStyle, 'liquid_glass');
      expect(parsed.isLiquidGlass, isTrue);
      expect(parsed.fontPreset, 'plus_jakarta');
      expect(parsed.allowUserOverride, isFalse);

      expect(AppTheme.resolveFontFamily('inter'), 'Inter');
      expect(AppTheme.resolveFontFamily('plus_jakarta'), 'PlusJakartaSans');
      expect(AppTheme.resolveFontFamily('sf_pro_system'), isNull);
    });

    testWidgets('ProfileScreen exposes Liquid Glass toggle when override allowed and locks when managed by platform', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true);
      state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

      await tester.pumpWidget(_wrapTestApp(state, const ProfileScreen()));
      await tester.pumpAndSettle();

      // Default is Classic (not liquid glass)
      expect(state.isLiquidGlassEnabled, isFalse);

      // Expand Appearance section
      await tester.ensureVisible(find.byKey(const Key('profile_appearance_tile')));
      await tester.tap(find.byKey(const Key('profile_appearance_tile')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('profile_liquid_glass_toggle')), findsOneWidget);
      await tester.ensureVisible(find.byKey(const Key('profile_liquid_glass_toggle')));
      await tester.tap(find.byKey(const Key('profile_liquid_glass_toggle')));
      await tester.pumpAndSettle();
      expect(state.isLiquidGlassEnabled, isTrue);

      // Server locks override -> toggle replaced by 'Managed by platform' hint
      state.applyServerAppearance(
        const AppAppearanceConfig(
          uiStyle: 'classic',
          fontPreset: 'plus_jakarta',
          allowUserOverride: false,
        ),
      );
      await tester.pumpAndSettle();
      expect(state.isLiquidGlassEnabled, isFalse);
      expect(state.activeFontPreset, 'plus_jakarta');
      expect(find.byKey(const Key('profile_liquid_glass_toggle')), findsNothing);
      expect(
        find.byKey(const Key('profile_appearance_managed_hint')),
        findsOneWidget,
      );
    });

    testWidgets('MainShell switches BottomNavBar to BackdropFilter Liquid Glass dock when enabled', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true);
      state.seedForTest(onboardingDone: true, guestMode: true, stores: api.stores);

      await tester.pumpWidget(_wrapTestApp(state, const MainShell()));
      await tester.pump(const Duration(milliseconds: 200));
      // Classic default: ZERO BackdropFilter overhead!
      expect(find.byType(BackdropFilter), findsNothing);

      // Toggle Liquid Glass ON -> frosted BackdropFilter dock activates cleanly!
      await state.setLocalGlassOverride(true);
      await tester.pump(const Duration(milliseconds: 200));
      expect(find.byType(BackdropFilter), findsAtLeastNWidgets(1));
      expect(tester.takeException(), isNull);
    });
  });

  group('F3 — Dedicated Auth Screens, Firebase OTP Mode & Registration Gating (#4)', () {
    test('parses apple_login_enabled, sms_otp_enabled, firebase_phone_auth_enabled & OtpRequestResult', () {
      final g = GoogleAuthConfig.fromJson({
        'enabled_for_customers': true,
        'apple_login_enabled': true,
        'client_id': 'cid-1',
      });
      expect(g.appleEnabledForCustomers, isTrue);

      final methods = PublicAuthMethods.fromJson({
        'email_password': true,
        'phone_otp': true,
        'allow_registration': false,
        'sms_gateway_active': false,
        'firebase_phone_auth_enabled': true,
        'user_app_appearance': {
          'ui_style': 'liquid_glass',
          'font_preset': 'dm_sans',
          'allow_user_override': true,
        },
      });
      expect(methods.allowRegistration, isFalse);
      expect(methods.smsOtpEnabled, isFalse);
      expect(methods.firebasePhoneAuthEnabled, isTrue);
      expect(methods.userAppAppearance.isLiquidGlass, isTrue);

      final fbRes = OtpRequestResult.fromJson({
        'status': 'firebase',
        'message': 'Use Firebase Phone Auth',
      });
      expect(fbRes.isFirebaseMode, isTrue);
      expect(fbRes.devOtp, isNull);
    });

    testWidgets('AuthScreen pushes dedicated EmailSignInScreen & CreateAccountScreen and hides Create Account when allowRegistration=false', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true);
      state.seedForTest(
        authMethods: const PublicAuthMethods(
          emailPassword: true,
          phoneOtp: true,
          allowRegistration: true,
        ),
      );

      await tester.pumpWidget(_wrapTestApp(state, const AuthScreen()));
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.byKey(const Key('auth_email_mode_btn')));
      await tester.tap(find.byKey(const Key('auth_email_mode_btn')));
      await tester.pumpAndSettle();
      expect(find.byType(EmailSignInScreen), findsOneWidget);
      expect(find.byKey(const Key('auth_email_field')), findsOneWidget);

      await tester.ensureVisible(
        find.byKey(const Key('email_sign_in_goto_register_btn')),
      );
      await tester.tap(find.byKey(const Key('email_sign_in_goto_register_btn')));
      await tester.pumpAndSettle();
      expect(find.byType(CreateAccountScreen), findsOneWidget);
      expect(find.byKey(const Key('auth_register_name_field')), findsOneWidget);

      // Now disable registration -> Create Account button is hidden!
      state.seedForTest(
        authMethods: const PublicAuthMethods(
          emailPassword: true,
          phoneOtp: true,
          allowRegistration: false,
        ),
      );
      await tester.pumpWidget(_wrapTestApp(state, const AuthScreen()));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('auth_register_mode_btn')), findsNothing);
    });
  });

  group('F3 — Terminal Order Statuses (delivery_failed & expired) & Error Humanizer (#7, #9)', () {
    testWidgets('LiveTrackingScreen displays clear red status card + Support CTA for delivery_failed and expired', (tester) async {
      final api = FakeUserApiClient();
      final state = AppState(api: api, skipInitialLoad: true);

      const failedTrack = LiveOrderTrack(
        orderNumber: 'TZ-FAIL-1',
        status: 'delivery_failed',
        deliveryStatus: 'failed',
        totalPaise: 24900,
        itemCount: 2,
        storeName: 'FreshBasket Indiranagar',
        storeSlug: 'freshbasket-indiranagar',
        showLiveMap: false,
      );
      await tester.pumpWidget(
        _wrapTestApp(
          state,
          const LiveTrackingScreen(
            orderNumber: 'TZ-FAIL-1',
            initialTrack: failedTrack,
            enableAutoPoll: false,
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.byKey(const Key('live_tracking_cancelled_notice')), findsOneWidget);
      expect(find.byKey(const Key('live_tracking_failed_support_btn')), findsOneWidget);
      expect(find.text('Contact Store Support'), findsOneWidget);
      expect(find.byKey(const Key('live_tracking_progress_bar')), findsNothing);

      const expiredTrack = LiveOrderTrack(
        orderNumber: 'TZ-EXP-1',
        status: 'expired',
        totalPaise: 19900,
        itemCount: 1,
        storeName: 'FreshBasket Indiranagar',
        storeSlug: 'freshbasket-indiranagar',
        showLiveMap: false,
      );
      await tester.pumpWidget(
        _wrapTestApp(
          state,
          const LiveTrackingScreen(
            orderNumber: 'TZ-EXP-1',
            initialTrack: expiredTrack,
            enableAutoPoll: false,
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 200));
      expect(find.textContaining('expired'), findsAtLeastNWidgets(1));
      expect(find.byKey(const Key('live_tracking_progress_bar')), findsNothing);
    });

    test('UserErrorHumanizer strips raw Exception/DioException prefixes and internal URLs', () {
      expect(
        UserErrorHumanizer.humanize(
          'Exception: SocketException: Failed host lookup: http://127.0.0.1:8000/api/v1/public/stores',
        ),
        isNot(contains('127.0.0.1')),
      );
      expect(
        UserErrorHumanizer.humanize(
          'DioException [connection timeout]: The request took longer than 0:00:15.000000',
        ),
        isNot(contains('DioException')),
      );
      expect(
        UserErrorHumanizer.humanize('FormatException: Unexpected character'),
        isNot(contains('FormatException')),
      );
    });
  });
}
