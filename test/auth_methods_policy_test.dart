import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/theme.dart';
import 'package:pos_app/data/pos_api_client.dart';
import 'package:pos_app/features/auth/auth_screen.dart';

class _FakeAuthPolicyApiClient extends PosApiClient {
  _FakeAuthPolicyApiClient({
    required super.baseUrl,
    super.token,
    this.authMethods = const {
      'email_password': true,
      'phone_otp': true,
      'allow_registration': true,
      'require_email_verification': false,
      'require_admin_approval': false,
    },
    this.registerResponse,
    this.onFetchAuthMethods,
  });

  final Map<String, dynamic> authMethods;
  final Map<String, dynamic>? registerResponse;
  final VoidCallback? onFetchAuthMethods;

  @override
  Future<Map<String, dynamic>> fetchPublicAuthMethods() async {
    onFetchAuthMethods?.call();
    return Map<String, dynamic>.from(authMethods);
  }

  @override
  Future<Map<String, dynamic>> registerTenant({
    required String businessName,
    required String ownerName,
    required String email,
    required String password,
    String? slug,
    String? phone,
    String? otp,
    String storeType = 'Supermarket & Grocery',
    bool seedDemo = true,
    String deviceName = 'SelfX POS Terminal',
  }) async {
    return Map<String, dynamic>.from(
      registerResponse ??
          {
            'approval_required': true,
            'verification_required': false,
            'message':
                'Store created. A platform admin must approve it before you can sign in.',
          },
    );
  }
}

void main() {
  group('Track F3 — POS App Super Admin Auth Settings Parity', () {
    test('PosApiClient.fetchPublicAuthMethods parses response, falls back on 404, and fails open offline', () async {
      final visited = <String>[];
      final dio = Dio(BaseOptions(baseUrl: 'https://pos.example.com/api/v1'));
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            visited.add(options.path);
            if (options.path == '/public/auth/methods') {
              handler.resolve(
                Response(
                  requestOptions: options,
                  statusCode: 200,
                  data: {
                    'data': {
                      'email_password': false,
                      'phone_otp': true,
                      'allow_registration': false,
                      'require_email_verification': true,
                      'require_admin_approval': true,
                    },
                  },
                ),
              );
              return;
            }
            handler.reject(DioException(requestOptions: options));
          },
        ),
      );
      final api = PosApiClient(baseUrl: 'https://pos.example.com', dio: dio);
      final parsed = await api.fetchPublicAuthMethods();
      expect(visited, ['/public/auth/methods']);
      expect(parsed['email_password'], isFalse);
      expect(parsed['phone_otp'], isTrue);
      expect(parsed['allow_registration'], isFalse);
      expect(parsed['require_email_verification'], isTrue);
      expect(parsed['require_admin_approval'], isTrue);

      // 404 fallback to /public/auth-methods
      final fallbackPaths = <String>[];
      final fallbackDio = Dio(BaseOptions(baseUrl: 'https://pos.example.com/api/v1'));
      fallbackDio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            fallbackPaths.add(options.path);
            if (options.path == '/public/auth/methods') {
              handler.reject(
                DioException(
                  requestOptions: options,
                  response: Response(requestOptions: options, statusCode: 404),
                  type: DioExceptionType.badResponse,
                ),
              );
              return;
            }
            if (options.path == '/public/auth-methods') {
              handler.resolve(
                Response(
                  requestOptions: options,
                  statusCode: 200,
                  data: {
                    'data': {
                      'email_password': true,
                      'phone_otp': false,
                      'allow_registration': false,
                    },
                  },
                ),
              );
              return;
            }
            handler.reject(DioException(requestOptions: options));
          },
        ),
      );
      final fallbackApi =
          PosApiClient(baseUrl: 'https://pos.example.com', dio: fallbackDio);
      final fallbackRes = await fallbackApi.fetchPublicAuthMethods();
      expect(fallbackPaths, ['/public/auth/methods', '/public/auth-methods']);
      expect(fallbackRes['phone_otp'], isFalse);
      expect(fallbackRes['allow_registration'], isFalse);

      // Offline failure -> fails open to safe defaults
      final offlineDio = Dio(BaseOptions(baseUrl: 'https://offline.local/api/v1'));
      offlineDio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            handler.reject(
              DioException(
                requestOptions: options,
                type: DioExceptionType.connectionError,
              ),
            );
          },
        ),
      );
      final offlineApi =
          PosApiClient(baseUrl: 'https://offline.local', dio: offlineDio);
      final defaults = await offlineApi.fetchPublicAuthMethods();
      expect(defaults['email_password'], isTrue);
      expect(defaults['phone_otp'], isTrue);
      expect(defaults['allow_registration'], isTrue);
      expect(defaults['require_email_verification'], isFalse);
      expect(defaults['require_admin_approval'], isFalse);
    });

    testWidgets(
      'allow_registration == false hides Register tab and Create Store Account footer link',
      (tester) async {
        tester.view.physicalSize = const Size(1280, 900);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(() => tester.view.resetPhysicalSize());

        await tester.pumpWidget(
          MaterialApp(
            theme: PosTheme.light(),
            home: PosAuthScreen(
              initialBaseUrl: 'https://pos.example.com',
              onAuthenticated: (_) {},
              onToggleTheme: () {},
              apiClientBuilder: (url, token) => _FakeAuthPolicyApiClient(
                baseUrl: url,
                token: token,
                authMethods: const {
                  'email_password': true,
                  'phone_otp': true,
                  'allow_registration': false,
                },
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.byKey(const ValueKey('pos-auth-register-tab')), findsNothing);
        expect(find.text('Register'), findsNothing);
        expect(find.text('Create Store Account'), findsNothing);
        expect(find.text('Email / Password'), findsOneWidget);
        expect(find.text('Mobile OTP'), findsOneWidget);
      },
    );

    testWidgets(
      'email_password == false && phone_otp == true hides Email/Password sign-in and defaults straight to Mobile OTP',
      (tester) async {
        tester.view.physicalSize = const Size(1280, 900);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(() => tester.view.resetPhysicalSize());

        await tester.pumpWidget(
          MaterialApp(
            theme: PosTheme.light(),
            home: PosAuthScreen(
              initialBaseUrl: 'https://pos.example.com',
              onAuthenticated: (_) {},
              onToggleTheme: () {},
              apiClientBuilder: (url, token) => _FakeAuthPolicyApiClient(
                baseUrl: url,
                token: token,
                authMethods: const {
                  'email_password': false,
                  'phone_otp': true,
                  'allow_registration': true,
                },
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('Email / Password'), findsNothing);
        expect(find.text('Email or Phone'), findsNothing);
        expect(find.text('Password'), findsNothing);
        expect(find.text('Mobile Number'), findsOneWidget);
        expect(find.text('Send OTP'), findsOneWidget);
      },
    );

    testWidgets(
      'phone_otp == false && email_password == true hides Mobile OTP sign-in tab and phone OTP verification block on Register',
      (tester) async {
        tester.view.physicalSize = const Size(1280, 1080);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(() => tester.view.resetPhysicalSize());

        await tester.pumpWidget(
          MaterialApp(
            theme: PosTheme.light(),
            home: PosAuthScreen(
              initialBaseUrl: 'https://pos.example.com',
              onAuthenticated: (_) {},
              onToggleTheme: () {},
              apiClientBuilder: (url, token) => _FakeAuthPolicyApiClient(
                baseUrl: url,
                token: token,
                authMethods: const {
                  'email_password': true,
                  'phone_otp': false,
                  'allow_registration': true,
                },
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Sign-in card shows Email/Password only (no Mobile OTP toggle or Send OTP)
        expect(find.text('Mobile OTP'), findsNothing);
        expect(find.text('Send OTP'), findsNothing);
        expect(find.text('Email or Phone'), findsOneWidget);
        expect(find.text('Password'), findsOneWidget);

        // Open Register form -> Mobile Number field remains optional, Verify via OTP hidden!
        await tester.tap(find.byKey(const ValueKey('pos-auth-register-tab')));
        await tester.pumpAndSettle();
        expect(find.text('Mobile Number (Optional)'), findsOneWidget);
        expect(find.text('Verify via OTP'), findsNothing);
        expect(find.byKey(const ValueKey('reg-verify-otp-link')), findsNothing);
      },
    );

    testWidgets(
      'held registration with approval_required == true displays server message on Sign In without crashing',
      (tester) async {
        tester.view.physicalSize = const Size(1280, 1080);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(() => tester.view.resetPhysicalSize());

        var authenticatedCalled = false;
        const heldMessage =
            'Store created. A platform admin must approve it before you can sign in.';

        await tester.pumpWidget(
          MaterialApp(
            theme: PosTheme.light(),
            home: PosAuthScreen(
              initialBaseUrl: 'https://pos.example.com',
              onAuthenticated: (_) => authenticatedCalled = true,
              onToggleTheme: () {},
              apiClientBuilder: (url, token) => _FakeAuthPolicyApiClient(
                baseUrl: url,
                token: token,
                authMethods: const {
                  'email_password': true,
                  'phone_otp': true,
                  'allow_registration': true,
                  'require_admin_approval': true,
                },
                registerResponse: const {
                  'approval_required': true,
                  'verification_required': false,
                  'message': heldMessage,
                },
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Open Register form
        await tester.tap(find.byKey(const ValueKey('pos-auth-register-tab')));
        await tester.pumpAndSettle();

        // Policy notice shown on register screen
        expect(
          find.byKey(const ValueKey('reg-approval-policy-banner')),
          findsOneWidget,
        );

        await tester.enterText(
          find.byKey(const ValueKey('reg-business-name')),
          'Emerald Mart',
        );
        await tester.enterText(
          find.byKey(const ValueKey('reg-owner-name')),
          'Riya Nair',
        );
        await tester.enterText(
          find.byKey(const ValueKey('reg-email')),
          'riya@emeraldmart.in',
        );
        await tester.enterText(
          find.byKey(const ValueKey('reg-password')),
          'SecurePass123!',
        );

        final submitBtn =
            find.widgetWithText(ElevatedButton, 'Create Store Account');
        await tester.ensureVisible(submitBtn);
        await tester.tap(submitBtn);
        await tester.pumpAndSettle();

        expect(tester.takeException(), isNull);
        expect(authenticatedCalled, isFalse);
        // Returned cleanly to Sign In card with clear server message in _notice
        expect(find.byKey(const ValueKey('step-signin')), findsOneWidget);
        expect(find.text(heldMessage), findsOneWidget);
      },
    );

    testWidgets(
      'changing server URL re-fetches auth methods and exits Register step when allow_registration becomes false',
      (tester) async {
        tester.view.physicalSize = const Size(1280, 1080);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(() => tester.view.resetPhysicalSize());

        final fetchedUrls = <String>[];
        await tester.pumpWidget(
          MaterialApp(
            theme: PosTheme.light(),
            home: PosAuthScreen(
              initialBaseUrl: 'https://open.example.com',
              onAuthenticated: (_) {},
              onToggleTheme: () {},
              apiClientBuilder: (url, token) {
                final isRestricted = url.contains('restricted.example.com');
                return _FakeAuthPolicyApiClient(
                  baseUrl: url,
                  token: token,
                  onFetchAuthMethods: () => fetchedUrls.add(url),
                  authMethods: {
                    'email_password': true,
                    'phone_otp': true,
                    'allow_registration': !isRestricted,
                  },
                );
              },
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(fetchedUrls, ['https://open.example.com']);
        // Enter Register step while allowed
        await tester.tap(find.byKey(const ValueKey('pos-auth-register-tab')));
        await tester.pumpAndSettle();
        expect(find.byKey(const ValueKey('step-register')), findsOneWidget);

        // Open Server Setup from Register card and switch to restricted server
        await tester.tap(find.text('Change'));
        await tester.pumpAndSettle();
        final urlField = find.widgetWithText(TextField, 'Server Base URL');
        await tester.enterText(urlField, 'https://restricted.example.com');
        await tester.tap(find.text('Save Server'));
        await tester.pumpAndSettle();

        expect(
          fetchedUrls,
          ['https://open.example.com', 'https://restricted.example.com'],
        );
        expect(find.byKey(const ValueKey('step-signin')), findsOneWidget);
        expect(find.byKey(const ValueKey('pos-auth-register-tab')), findsNothing);
      },
    );
  });
}
