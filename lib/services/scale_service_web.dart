import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:flutter/foundation.dart';
import 'scale_service.dart';

JSObject? _activePort;
JSObject? _activeReader;
JSObject? _activeWriter;
Timer? _pollTimer;
bool _reading = false;

Future<void> disconnectScaleImpl({required ValueNotifier<PosScaleState> state}) async {
  _reading = false;
  _pollTimer?.cancel();
  _pollTimer = null;

  try {
    final r = _activeReader;
    if (r != null) {
      await r.callMethod<JSPromise<JSAny?>>('cancel'.toJS).toDart;
    }
  } catch (_) {}
  try {
    _activeWriter?.callMethod<JSAny?>('releaseLock'.toJS);
  } catch (_) {}
  try {
    final p = _activePort;
    if (p != null) {
      await p.callMethod<JSPromise<JSAny?>>('close'.toJS).toDart;
    }
  } catch (_) {}

  _activeReader = null;
  _activeWriter = null;
  _activePort = null;
  state.value = const PosScaleState(
    connected: false,
    liveWeightKg: 0.0,
    statusText: 'Scale not connected',
  );
}

Future<void> connectScaleImpl({
  required ValueNotifier<PosScaleState> state,
  required int baudRate,
  required int dataBits,
  required String parity,
  required String unitMode,
  String? portId,
  String weightRequestCommand = '',
}) async {
  if (state.value.connected) {
    await disconnectScaleImpl(state: state);
    return;
  }

  final nav = globalContext.getProperty<JSObject?>('navigator'.toJS);
  if (nav == null || !nav.hasProperty('serial'.toJS).toDart) {
    state.value = state.value.copyWith(
      connected: false,
      statusText: 'Web Serial not supported in this browser (use Chrome, Edge, or Desktop/Android POS app)',
    );
    return;
  }

  try {
    state.value = state.value.copyWith(statusText: 'Requesting serial port...');
    final serial = nav.getProperty<JSObject>('serial'.toJS);
    final port = await serial.callMethod<JSPromise<JSObject>>('requestPort'.toJS).toDart;

    final openOpts = JSObject();
    openOpts.setProperty('baudRate'.toJS, baudRate.toJS);
    openOpts.setProperty('dataBits'.toJS, dataBits.toJS);
    openOpts.setProperty('stopBits'.toJS, 1.toJS);
    openOpts.setProperty('parity'.toJS, parity.toJS);
    await port.callMethod<JSPromise<JSAny?>>('open'.toJS, openOpts).toDart;

    _activePort = port;
    _reading = true;
    state.value = PosScaleState(
      connected: true,
      liveWeightKg: 0.0,
      statusText: 'Scale connected ($baudRate baud · Web Serial)',
      portLabel: 'Web Serial ($baudRate)',
    );

    // Optional polling command (e.g. W\r\n)
    final trimmedCmd = weightRequestCommand.trim();
    if (trimmedCmd.isNotEmpty) {
      try {
        final writable = port.getProperty<JSObject?>('writable'.toJS);
        if (writable != null) {
          final writer = writable.callMethod<JSObject>('getWriter'.toJS);
          _activeWriter = writer;
          final encoderCtor = globalContext.getProperty<JSFunction>('TextEncoder'.toJS);
          final encoder = encoderCtor.callAsConstructor<JSObject>();
          final payload = encoder.callMethod<JSAny?>(
            'encode'.toJS,
            unescapeSerialCommand(trimmedCmd).toJS,
          );
          _pollTimer = Timer.periodic(const Duration(milliseconds: 420), (_) {
            if (!_reading) return;
            try {
              writer.callMethod<JSPromise<JSAny?>>('write'.toJS, payload);
            } catch (_) {}
          });
        }
      } catch (_) {}
    }

    // Continuous stream reading via TextDecoderStream
    final readable = port.getProperty<JSObject?>('readable'.toJS);
    if (readable != null) {
      final decoderStreamCtor = globalContext.getProperty<JSFunction>('TextDecoderStream'.toJS);
      final textDecoder = decoderStreamCtor.callAsConstructor<JSObject>();
      final decoderWritable = textDecoder.getProperty<JSObject>('writable'.toJS);
      // Fire-and-forget pipe
      readable.callMethod<JSPromise<JSAny?>>('pipeTo'.toJS, decoderWritable);
      final decoderReadable = textDecoder.getProperty<JSObject>('readable'.toJS);
      final reader = decoderReadable.callMethod<JSObject>('getReader'.toJS);
      _activeReader = reader;

      unawaited(_readLoop(reader, state, unitMode));
    }
  } catch (e) {
    final msg = e.toString().replaceAll('NotFoundError: ', '');
    state.value = PosScaleState(
      connected: false,
      liveWeightKg: 0.0,
      statusText: msg.contains('No port selected') ? 'Scale not connected' : 'Scale error: $msg',
    );
  }
}

Future<void> _readLoop(
  JSObject reader,
  ValueNotifier<PosScaleState> state,
  String unitMode,
) async {
  var buffer = '';
  try {
    while (_reading) {
      final chunk = await reader.callMethod<JSPromise<JSObject>>('read'.toJS).toDart;
      final done = (chunk.getProperty<JSBoolean?>('done'.toJS))?.toDart ?? true;
      if (done) break;
      final val = (chunk.getProperty<JSString?>('value'.toJS))?.toDart;
      if (val != null && val.isNotEmpty) {
        buffer += val;
        final lines = buffer.split(RegExp(r'[\r\n]+'));
        buffer = lines.isNotEmpty ? lines.removeLast() : '';
        for (final line in lines) {
          final parsed = parseWeightFromSerialLine(line, unitMode);
          if (parsed != null) {
            state.value = state.value.copyWith(
              liveWeightKg: parsed,
              lastRawLine: line.trim(),
            );
          }
        }
      }
    }
  } catch (_) {
    if (_reading) {
      await disconnectScaleImpl(state: state);
    }
  }
}
