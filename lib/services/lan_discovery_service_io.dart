import 'dart:async';
import 'dart:collection';
import 'dart:io';
import 'dart:typed_data';
import 'lan_discovery_service.dart';

bool _isPrivateIpv4(String ip) {
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  if (ip.startsWith('172.')) {
    final parts = ip.split('.');
    if (parts.length == 4) {
      final second = int.tryParse(parts[1]) ?? -1;
      return second >= 16 && second <= 31;
    }
  }
  return false;
}

Future<List<String>> detectLocalIpv4AddressesImpl() async {
  try {
    final interfaces = await NetworkInterface.list(
      type: InternetAddressType.IPv4,
      includeLoopback: false,
      includeLinkLocal: false,
    );
    final privateIps = <String>[];
    final otherIps = <String>[];
    for (final iface in interfaces) {
      for (final addr in iface.addresses) {
        final ip = addr.address.trim();
        if (ip.isEmpty || ip.startsWith('169.254.')) continue;
        if (_isPrivateIpv4(ip)) {
          if (!privateIps.contains(ip)) privateIps.add(ip);
        } else {
          if (!otherIps.contains(ip)) otherIps.add(ip);
        }
      }
    }
    return [...privateIps, ...otherIps];
  } catch (_) {
    return const [];
  }
}

/// Safe single-subscription byte reader over a TCP [Socket] that supports
/// sequential timed reads without throwing `StreamIterator` `StateError`
/// after a previous read timed out (`F-56`).
class _SocketByteReader {
  final Queue<int> _buffer = Queue<int>();
  Completer<int?>? _waiter;
  StreamSubscription<Uint8List>? _sub;
  bool _closed = false;

  _SocketByteReader(Socket socket) {
    _sub = socket.listen(
      (Uint8List chunk) {
        if (chunk.isEmpty) return;
        for (final b in chunk) {
          _buffer.add(b & 0xFF);
        }
        final waiter = _waiter;
        if (waiter != null && !waiter.isCompleted && _buffer.isNotEmpty) {
          _waiter = null;
          waiter.complete(_buffer.removeFirst());
        }
      },
      onError: (_) => _finish(),
      onDone: _finish,
      cancelOnError: true,
    );
  }

  void _finish() {
    _closed = true;
    final waiter = _waiter;
    if (waiter != null && !waiter.isCompleted) {
      _waiter = null;
      waiter.complete(null);
    }
  }

  Future<int?> readByte(Duration timeout) async {
    if (_buffer.isNotEmpty) {
      return _buffer.removeFirst();
    }
    if (_closed) return null;
    final completer = Completer<int?>();
    _waiter = completer;
    try {
      return await completer.future.timeout(timeout, onTimeout: () {
        if (identical(_waiter, completer)) {
          _waiter = null;
        }
        return null;
      });
    } catch (_) {
      if (identical(_waiter, completer)) {
        _waiter = null;
      }
      return null;
    }
  }

  Future<void> dispose() async {
    _finish();
    try {
      await _sub?.cancel();
    } catch (_) {}
    _sub = null;
  }
}

Future<int?> _querySingleStatusByte(
  Socket socket,
  _SocketByteReader reader,
  List<int> command,
  Duration readTimeout,
) async {
  try {
    socket.add(command);
    await socket.flush();
    return await reader.readByte(readTimeout);
  } catch (_) {
    return null;
  }
}

Future<EscPosPrinterStatus> probePrinterStatusImpl(
  String host, {
  int port = 9100,
  Duration connectTimeout = const Duration(milliseconds: 600),
  Duration readTimeout = const Duration(milliseconds: 350),
}) async {
  final trimmed = host.trim();
  if (trimmed.isEmpty) {
    return const EscPosPrinterStatus(reachable: false, online: false);
  }
  Socket? socket;
  _SocketByteReader? reader;
  try {
    socket = await Socket.connect(trimmed, port, timeout: connectTimeout);
    reader = _SocketByteReader(socket);

    final s1 = await _querySingleStatusByte(
      socket,
      reader,
      EscPosStatusCommands.printerStatus,
      readTimeout,
    );

    int? s2;
    int? s4;
    if (s1 != null) {
      s2 = await _querySingleStatusByte(
        socket,
        reader,
        EscPosStatusCommands.offlineCause,
        const Duration(milliseconds: 220),
      );
      s4 = await _querySingleStatusByte(
        socket,
        reader,
        EscPosStatusCommands.paperSensor,
        const Duration(milliseconds: 220),
      );
    }

    return EscPosPrinterStatus.parse(
      reachable: true,
      status1: s1,
      status2: s2,
      status4: s4,
    );
  } catch (_) {
    return const EscPosPrinterStatus(reachable: false, online: false);
  } finally {
    await reader?.dispose();
    try {
      socket?.destroy();
    } catch (_) {}
  }
}

Future<List<LanDiscoveredPrinter>> scanSubnetImpl({
  String? subnetOrIp,
  int port = 9100,
  int maxConcurrency = 24,
  Duration connectTimeout = const Duration(milliseconds: 450),
  void Function(int scanned, int total)? onProgress,
}) async {
  final localIps = await detectLocalIpv4AddressesImpl();
  final targetSeed = (subnetOrIp != null && subnetOrIp.trim().isNotEmpty)
      ? subnetOrIp.trim()
      : (localIps.isNotEmpty ? localIps.first : '');
  if (targetSeed.isEmpty) return const [];

  final localExclude = localIps.isNotEmpty ? localIps.first : null;
  final hosts = buildSubnet24Hosts(targetSeed, excludeHost: localExclude);
  if (hosts.isEmpty) return const [];

  final queue = Queue<String>.from(hosts);
  final found = <LanDiscoveredPrinter>[];
  final total = hosts.length;
  var scanned = 0;

  final workers = maxConcurrency.clamp(1, 48);
  Future<void> worker() async {
    while (queue.isNotEmpty) {
      final host = queue.removeFirst();
      final sw = Stopwatch()..start();
      Socket? sock;
      try {
        sock = await Socket.connect(host, port, timeout: connectTimeout);
        sw.stop();
        final latency = sw.elapsedMilliseconds;
        sock.destroy();
        sock = null;

        final status = await probePrinterStatusImpl(
          host,
          port: port,
          connectTimeout: connectTimeout,
          readTimeout: const Duration(milliseconds: 300),
        );
        found.add(LanDiscoveredPrinter(
          host: host,
          port: port,
          latencyMs: latency,
          status: status.reachable
              ? status
              : const EscPosPrinterStatus(reachable: true, online: true),
        ));
      } catch (_) {
        try {
          sock?.destroy();
        } catch (_) {}
      } finally {
        scanned++;
        onProgress?.call(scanned, total);
      }
    }
  }

  await Future.wait(List.generate(workers, (_) => worker()));
  found.sort((a, b) => a.host.compareTo(b.host));
  return found;
}
