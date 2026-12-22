import 'package:flutter_test/flutter_test.dart';
import 'package:pos_app/core/observability.dart';

void main() {
  setUp(() {
    Observability.resetForTesting();
  });

  test('Observability maintains bounded redacted breadcrumbs and safely no-ops when DSN is empty', () async {
    expect(Observability.isEnabled, isFalse);

    Observability.setTerminalContext(
      tenantSlug: 'freshmart',
      storeId: 'store-01',
      terminalId: 'term-01',
      terminalCode: 'POS-01',
      workspace: 'posCounter',
    );

    for (var i = 0; i < Observability.maxBreadcrumbs + 5; i++) {
      Observability.addBreadcrumb(
        'pos.scan',
        'Scanned item $i with Bearer secretToken123',
        data: <String, dynamic>{
          'sku': 'SKU-$i',
          'supervisor_pin': '1234',
          'token': 'top-secret',
        },
      );
    }

    final crumbs = Observability.breadcrumbs;
    expect(crumbs.length, Observability.maxBreadcrumbs);
    expect(crumbs.first.message, contains('Scanned item 5'));
    expect(crumbs.last.message, contains('Bearer [REDACTED]'));
    expect(crumbs.last.message, isNot(contains('secretToken123')));
    expect(crumbs.last.data?['supervisor_pin'], '[REDACTED]');
    expect(crumbs.last.data?['token'], '[REDACTED]');
    expect(crumbs.last.data?['sku'], 'SKU-44');

    final eventId = await Observability.captureException(
      StateError('Simulated offline queue error'),
      stackTrace: StackTrace.current,
    );
    expect(eventId, isNull);

    final parsed = Observability.parseDsn('https://abc123@o1.ingest.sentry.io/42');
    expect(parsed, isNotNull);
    expect(parsed!.envelopeUrl, 'https://o1.ingest.sentry.io/api/42/envelope/');
    expect(parsed.publicKey, 'abc123');
  });
}
