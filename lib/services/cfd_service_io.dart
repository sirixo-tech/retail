import 'dart:async';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'cfd_service.dart';

const MethodChannel _cfdChannel = MethodChannel('com.selfx.pos/hardware');

bool get supportsSecondaryBrowserWindow => false;

bool get _supportsNativeSecondaryCfd => Platform.isAndroid || Platform.isWindows;

void publishCfdImpl(
  CfdPayload payload, {
  void Function(bool shown)? onNativeShown,
}) {
  if (_supportsNativeSecondaryCfd) {
    unawaited(
      showOnNativeSecondaryDisplayImpl(payload).then((shown) {
        onNativeShown?.call(shown);
      }).catchError((_) {
        onNativeShown?.call(false);
      }),
    );
  }
}

Future<bool> showOnNativeSecondaryDisplayImpl(CfdPayload payload) async {
  if (!_supportsNativeSecondaryCfd) return false;
  try {
    final res = await _cfdChannel.invokeMethod<bool>('showCfdPayload', {
      'payload': payload.toJson(),
    });
    return res == true;
  } catch (_) {
    return false;
  }
}

Future<void> dismissNativeSecondaryDisplayImpl() async {
  if (!_supportsNativeSecondaryCfd) return;
  try {
    await _cfdChannel.invokeMethod('dismissCfd');
  } catch (_) {}
}

void startListeningCfdImpl(ValueNotifier<CfdPayload> notifier) {}

bool openSecondaryWindowImpl() => false;
