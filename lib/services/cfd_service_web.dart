import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:flutter/foundation.dart';
import 'cfd_service.dart';

const String _kCfdChannel = 'selfx_pos_cfd';
const String _kCfdStorageKey = 'selfx_pos_cfd_state';

bool get supportsSecondaryBrowserWindow => true;

void publishCfdImpl(
  CfdPayload payload, {
  void Function(bool shown)? onNativeShown,
}) {
  try {
    final jsonStr = jsonEncode(payload.toJson());
    final storage = globalContext.getProperty<JSObject?>('localStorage'.toJS);
    storage?.callMethod<JSAny?>('setItem'.toJS, _kCfdStorageKey.toJS, jsonStr.toJS);

    if (globalContext.hasProperty('BroadcastChannel'.toJS).toDart) {
      final ctor = globalContext.getProperty<JSFunction>('BroadcastChannel'.toJS);
      final ch = ctor.callAsConstructor<JSObject>(_kCfdChannel.toJS);
      final jsonObj = globalContext.getProperty<JSObject>('JSON'.toJS);
      final jsPayload = jsonObj.callMethod<JSAny?>('parse'.toJS, jsonStr.toJS);
      ch.callMethod<JSAny?>('postMessage'.toJS, jsPayload);
      ch.callMethod<JSAny?>('close'.toJS);
    }
  } catch (_) {}
}

JSObject? _listeningChannel;
bool _storageBound = false;

void startListeningCfdImpl(ValueNotifier<CfdPayload> notifier) {
  // 1. Hydrate from localStorage immediately
  try {
    final storage = globalContext.getProperty<JSObject?>('localStorage'.toJS);
    final raw = storage?.callMethod<JSString?>('getItem'.toJS, _kCfdStorageKey.toJS)?.toDart;
    if (raw != null && raw.isNotEmpty) {
      notifier.value = CfdPayload.fromJson(
        Map<String, dynamic>.from(jsonDecode(raw) as Map),
      );
    }
  } catch (_) {}

  // 2. Listen via BroadcastChannel('selfx_pos_cfd') for zero-latency cross-window sync
  try {
    if (_listeningChannel == null && globalContext.hasProperty('BroadcastChannel'.toJS).toDart) {
      final ctor = globalContext.getProperty<JSFunction>('BroadcastChannel'.toJS);
      final ch = ctor.callAsConstructor<JSObject>(_kCfdChannel.toJS);
      _listeningChannel = ch;
      final onMsg = ((JSObject event) {
        try {
          final data = event.getProperty<JSAny?>('data'.toJS);
          if (data == null) return;
          final jsonObj = globalContext.getProperty<JSObject>('JSON'.toJS);
          final str = jsonObj.callMethod<JSString>('stringify'.toJS, data).toDart;
          notifier.value = CfdPayload.fromJson(
            Map<String, dynamic>.from(jsonDecode(str) as Map),
          );
        } catch (_) {}
      }).toJS;
      ch.setProperty('onmessage'.toJS, onMsg);
    }
  } catch (_) {}

  // 3. Fallback storage event listener
  if (!_storageBound) {
    _storageBound = true;
    try {
      final onStorage = ((JSObject event) {
        try {
          final key = event.getProperty<JSString?>('key'.toJS)?.toDart;
          final val = event.getProperty<JSString?>('newValue'.toJS)?.toDart;
          if (key == _kCfdStorageKey && val != null && val.isNotEmpty) {
            notifier.value = CfdPayload.fromJson(
              Map<String, dynamic>.from(jsonDecode(val) as Map),
            );
          }
        } catch (_) {}
      }).toJS;
      globalContext.callMethod<JSAny?>('addEventListener'.toJS, 'storage'.toJS, onStorage);
    } catch (_) {}
  }
}

bool openSecondaryWindowImpl() {
  try {
    final loc = globalContext.getProperty<JSObject?>('location'.toJS);
    final origin = loc?.getProperty<JSString?>('origin'.toJS)?.toDart ?? '';
    final pathname = loc?.getProperty<JSString?>('pathname'.toJS)?.toDart ?? '/';
    final url = '$origin$pathname?mode=customer-display';
    final win = globalContext.callMethod<JSObject?>(
      'open'.toJS,
      url.toJS,
      'selfx_pos_cfd_window'.toJS,
      'width=1280,height=800,noopener=no'.toJS,
    );
    return win != null;
  } catch (_) {
    return false;
  }
}

Future<bool> showOnNativeSecondaryDisplayImpl(CfdPayload payload) async => false;

Future<void> dismissNativeSecondaryDisplayImpl() async {}
