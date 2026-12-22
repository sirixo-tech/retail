import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'hardware_transport_io.dart';
import 'scale_service.dart';

const MethodChannel _nativeScaleChannel = MethodChannel('com.selfx.pos/hardware');

/// Strictly validates POSIX serial device paths so no untrusted string or
/// shell metacharacter can ever reach `stty` or `File` I/O (`F-12`).
final RegExp _safePosixSerialPath = RegExp(
  r'^/dev/(?:cu|tty)\.[A-Za-z0-9._-]+$|^/dev/tty(?:USB|ACM|AMA|S)\d+$',
);

Timer? _nativePollTimer;
bool _pollInFlight = false;
StreamSubscription<String>? _posixSub;
String? _activeWindowsPort;

Future<void> disconnectScaleImpl({required ValueNotifier<PosScaleState> state}) async {
  _nativePollTimer?.cancel();
  _nativePollTimer = null;
  _pollInFlight = false;
  await _posixSub?.cancel();
  _posixSub = null;

  final winPort = _activeWindowsPort;
  _activeWindowsPort = null;
  if (Platform.isWindows && winPort != null) {
    try {
      await _nativeScaleChannel.invokeMethod('closeSerialScale', {'port': winPort});
    } catch (_) {
      // Safe best-effort close during disconnect/dispose.
    }
  }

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

  state.value = state.value.copyWith(statusText: 'Scanning serial weighing scales...');
  final ports = await discoverSerialScalePorts();
  final target = (portId != null && portId.isNotEmpty)
      ? portId
      : (ports.isNotEmpty ? ports.first.id : '');

  if (target.isEmpty) {
    state.value = const PosScaleState(
      connected: false,
      liveWeightKg: 0.0,
      statusText: 'No USB / COM serial weighing scale detected. Plug in scale and retry.',
    );
    return;
  }

  final cmd = unescapeSerialCommand(weightRequestCommand.trim());

  if (Platform.isAndroid) {
    try {
      final firstLine = await _nativeScaleChannel.invokeMethod<String>('readUsbSerialLine', {
        'deviceName': target,
        'command': cmd,
      });
      state.value = PosScaleState(
        connected: true,
        liveWeightKg: parseWeightFromSerialLine(firstLine ?? '', unitMode) ?? 0.0,
        statusText: 'Scale connected (USB OTG · $baudRate baud)',
        portLabel: target,
        lastRawLine: firstLine?.trim(),
      );
      var consecutiveFailures = 0;
      _nativePollTimer = Timer.periodic(const Duration(milliseconds: 400), (_) async {
        if (_pollInFlight) return;
        _pollInFlight = true;
        try {
          final raw = await _nativeScaleChannel.invokeMethod<String>('readUsbSerialLine', {
            'deviceName': target,
            'command': cmd,
          });
          consecutiveFailures = 0;
          if (raw != null && raw.trim().isNotEmpty) {
            final parsed = parseWeightFromSerialLine(raw, unitMode);
            if (parsed != null) {
              state.value = state.value.copyWith(
                liveWeightKg: parsed,
                lastRawLine: raw.trim(),
              );
            }
          }
        } catch (err) {
          consecutiveFailures++;
          if (consecutiveFailures >= 5) {
            await disconnectScaleImpl(state: state);
            state.value = PosScaleState(
              connected: false,
              liveWeightKg: 0.0,
              statusText: 'Scale disconnected: $err',
            );
          }
        } finally {
          _pollInFlight = false;
        }
      });
    } catch (e) {
      state.value = PosScaleState(
        connected: false,
        liveWeightKg: 0.0,
        statusText: e.toString().replaceAll('PlatformException(', '').replaceAll(')', ''),
      );
    }
    return;
  }

  if (Platform.isWindows) {
    // Persistent Win32 COM handle opened once via C++ MethodChannel without
    // toggling DTR/RTS on every poll (`F-12`).
    try {
      final opened = await _nativeScaleChannel.invokeMethod<bool>('openSerialScale', {
        'port': target,
        'baudRate': baudRate,
        'dataBits': dataBits,
        'parity': parity,
        'stopBits': 1,
      });
      if (opened != true) {
        throw Exception('Unable to open COM port $target');
      }
      _activeWindowsPort = target;

      final firstLine = await _nativeScaleChannel.invokeMethod<String>('readSerialWeight', {
        'port': target,
        'baudRate': baudRate,
        'dataBits': dataBits,
        'parity': parity,
        'stopBits': 1,
        'command': cmd,
        'timeoutMs': 700,
      });
      state.value = PosScaleState(
        connected: true,
        liveWeightKg: parseWeightFromSerialLine(firstLine ?? '', unitMode) ?? 0.0,
        statusText: 'Scale connected ($target · $baudRate baud)',
        portLabel: target,
        lastRawLine: firstLine?.trim(),
      );
      var consecutiveFailures = 0;
      _nativePollTimer = Timer.periodic(const Duration(milliseconds: 350), (_) async {
        if (_pollInFlight) return;
        _pollInFlight = true;
        try {
          final raw = await _nativeScaleChannel.invokeMethod<String>('readSerialWeight', {
            'port': target,
            'baudRate': baudRate,
            'dataBits': dataBits,
            'parity': parity,
            'stopBits': 1,
            'command': cmd,
            'timeoutMs': 450,
          });
          consecutiveFailures = 0;
          if (raw != null && raw.trim().isNotEmpty) {
            final parsed = parseWeightFromSerialLine(raw, unitMode);
            if (parsed != null) {
              state.value = state.value.copyWith(
                liveWeightKg: parsed,
                lastRawLine: raw.trim(),
              );
            }
          }
        } catch (err) {
          consecutiveFailures++;
          if (consecutiveFailures >= 5) {
            await disconnectScaleImpl(state: state);
            state.value = PosScaleState(
              connected: false,
              liveWeightKg: 0.0,
              statusText: 'Scale disconnected ($target): $err',
            );
          }
        } finally {
          _pollInFlight = false;
        }
      });
    } catch (e) {
      await disconnectScaleImpl(state: state);
      state.value = PosScaleState(
        connected: false,
        liveWeightKg: 0.0,
        statusText:
            'Win32 COM scale error ($target): ${e.toString().replaceAll('PlatformException(', '').replaceAll(')', '')}',
      );
    }
    return;
  }

  // macOS / Linux serial port reader — direct argv `stty` + Dart File stream
  // (ZERO `sh -c` shell interpolation, `F-12`).
  if (!_safePosixSerialPath.hasMatch(target)) {
    state.value = PosScaleState(
      connected: false,
      liveWeightKg: 0.0,
      statusText: 'Rejected invalid serial port path: $target',
    );
    return;
  }
  final safeBaud = baudRate.clamp(300, 230400);
  final safeBits = dataBits == 7 ? 'cs7' : 'cs8';
  final parityFlag = switch (parity.toLowerCase()) {
    'even' => const ['parenb', '-parodd'],
    'odd' => const ['parenb', 'parodd'],
    _ => const ['-parenb'],
  };
  try {
    final deviceFlag = Platform.isMacOS ? '-f' : '-F';
    final sttyRes = await Process.run(
      'stty',
      [deviceFlag, target, '$safeBaud', safeBits, ...parityFlag, 'raw', '-echo'],
      runInShell: false,
    );
    if (sttyRes.exitCode != 0) {
      throw Exception('stty failed: ${sttyRes.stderr}');
    }
    final stream = File(target)
        .openRead()
        .transform(const Utf8Decoder(allowMalformed: true))
        .transform(const LineSplitter());
    state.value = PosScaleState(
      connected: true,
      liveWeightKg: 0.0,
      statusText: 'Scale connected ($target · $safeBaud baud)',
      portLabel: target,
    );
    _posixSub = stream.listen(
      (line) {
        final parsed = parseWeightFromSerialLine(line, unitMode);
        if (parsed != null) {
          state.value = state.value.copyWith(
            liveWeightKg: parsed,
            lastRawLine: line.trim(),
          );
        }
      },
      onError: (Object err) {
        unawaited(disconnectScaleImpl(state: state));
        state.value = PosScaleState(
          connected: false,
          liveWeightKg: 0.0,
          statusText: 'Serial scale disconnected ($target): $err',
        );
      },
      onDone: () {
        if (state.value.connected) {
          unawaited(disconnectScaleImpl(state: state));
        }
      },
    );
  } catch (e) {
    state.value = PosScaleState(
      connected: false,
      liveWeightKg: 0.0,
      statusText: 'Serial scale error ($target): $e',
    );
  }
}
