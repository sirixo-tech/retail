import 'hardware_transport.dart';
import 'lan_discovery_service_web.dart'
    if (dart.library.io) 'lan_discovery_service_io.dart' as impl;

/// Standard Epson ESC/POS Real-Time Status Transmission commands (`DLE EOT n`).
class EscPosStatusCommands {
  static const List<int> printerStatus = [0x10, 0x04, 0x01]; // DLE EOT 1
  static const List<int> offlineCause = [0x10, 0x04, 0x02]; // DLE EOT 2
  static const List<int> paperSensor = [0x10, 0x04, 0x04]; // DLE EOT 4
}

/// Decoded real-time status from ESC/POS `DLE EOT 1` (and optional `DLE EOT 2/4`).
class EscPosPrinterStatus {
  final bool reachable;
  final bool hasEscPosResponse;
  final bool online;
  final bool paperOut;
  final bool paperNearEnd;
  final bool coverOpen;
  final bool hasError;
  final bool drawerPinHigh;
  final int? rawStatus1;
  final int? rawStatus2;
  final int? rawStatus4;

  const EscPosPrinterStatus({
    required this.reachable,
    this.hasEscPosResponse = false,
    this.online = false,
    this.paperOut = false,
    this.paperNearEnd = false,
    this.coverOpen = false,
    this.hasError = false,
    this.drawerPinHigh = false,
    this.rawStatus1,
    this.rawStatus2,
    this.rawStatus4,
  });

  bool get isReady => reachable && online && !paperOut && !coverOpen && !hasError;

  String get statusLabel {
    if (!reachable) return 'Offline / Unreachable';
    if (paperOut) return 'Paper Out';
    if (coverOpen) return 'Cover Open';
    if (hasError) return 'Printer Error';
    if (!online) return 'Offline';
    if (paperNearEnd) return 'Online (Paper Low)';
    return hasEscPosResponse ? 'Online (Ready)' : 'Online (TCP 9100)';
  }

  /// Parses raw ESC/POS `DLE EOT 1` (`status1`), optional `DLE EOT 2` (`status2`),
  /// and optional `DLE EOT 4` (`status4`) bytes per Epson ESC/POS specification.
  factory EscPosPrinterStatus.parse({
    required bool reachable,
    int? status1,
    int? status2,
    int? status4,
  }) {
    if (!reachable) {
      return const EscPosPrinterStatus(reachable: false, online: false);
    }
    if (status1 == null && status2 == null && status4 == null) {
      return const EscPosPrinterStatus(
        reachable: true,
        hasEscPosResponse: false,
        online: true,
      );
    }

    // DLE EOT 1: bit 3 (0x08) = offline, bit 2 (0x04) = drawer pin high, bit 6 (0x40) = error
    final bool s1Valid = status1 != null && (status1 & 0x93) == 0x12;
    final bool isOnline = status1 == null ? true : (status1 & 0x08) == 0;
    final bool drawerHigh = status1 != null && (status1 & 0x04) != 0;
    bool error = status1 != null && (status1 & 0x40) != 0;

    // DLE EOT 2: bit 2 (0x04) = cover open, bit 5 (0x20) = paper-end stop, bit 6 (0x40) = error
    bool cover = false;
    bool outOfPaper = false;
    if (status2 != null) {
      if ((status2 & 0x04) != 0) cover = true;
      if ((status2 & 0x20) != 0) outOfPaper = true;
      if ((status2 & 0x40) != 0) error = true;
    }

    // DLE EOT 4: bits 2-3 (0x0C) = paper near-end, bits 5-6 (0x60) = paper not present
    bool nearEnd = false;
    if (status4 != null) {
      if ((status4 & 0x0C) == 0x0C) nearEnd = true;
      if ((status4 & 0x60) == 0x60) outOfPaper = true;
    }

    return EscPosPrinterStatus(
      reachable: true,
      hasEscPosResponse: s1Valid || status1 != null || status2 != null || status4 != null,
      online: isOnline && !cover && !outOfPaper,
      paperOut: outOfPaper,
      paperNearEnd: nearEnd,
      coverOpen: cover,
      hasError: error,
      drawerPinHigh: drawerHigh,
      rawStatus1: status1,
      rawStatus2: status2,
      rawStatus4: status4,
    );
  }
}

/// Discovered LAN / Wi-Fi ESC/POS thermal printer found on TCP port 9100.
class LanDiscoveredPrinter {
  final String host;
  final int port;
  final int latencyMs;
  final EscPosPrinterStatus status;

  const LanDiscoveredPrinter({
    required this.host,
    this.port = 9100,
    required this.latencyMs,
    required this.status,
  });

  DiscoveredHardwareDevice toHardwareDevice() => DiscoveredHardwareDevice(
        name: 'LAN Thermal Printer ($host)',
        id: '$host:$port',
        detail: '${status.statusLabel} · TCP $port · ${latencyMs}ms',
        transport: 'lan_tcp',
        connected: status.isReady || status.reachable,
      );
}

/// Extracts a clean 3-octet `/24` IPv4 prefix (e.g. `192.168.1`) from a host IP,
/// CIDR (`192.168.1.0/24`), or 3-octet prefix (`192.168.1`). Returns `null` if invalid.
String? extractSubnet24Prefix(String input) {
  final cleaned = input.trim().split('/').first.trim();
  if (cleaned.isEmpty) return null;
  final parts = cleaned.split('.');
  if (parts.length != 3 && parts.length != 4) return null;
  final octets = <int>[];
  for (final part in parts) {
    final n = int.tryParse(part);
    if (n == null || n < 0 || n > 255) return null;
    octets.add(n);
  }
  return '${octets[0]}.${octets[1]}.${octets[2]}';
}

/// Builds all 254 unicast host IPv4 addresses (`.1`..`.254`) for a `/24` subnet.
/// Optionally excludes the scanner's own local IP address.
List<String> buildSubnet24Hosts(
  String ipOrCidr, {
  String? excludeHost,
}) {
  final prefix = extractSubnet24Prefix(ipOrCidr);
  if (prefix == null) return const [];
  final skip = excludeHost?.trim();
  final hosts = <String>[];
  for (var last = 1; last <= 254; last++) {
    final ip = '$prefix.$last';
    if (skip != null && ip == skip) continue;
    hosts.add(ip);
  }
  return hosts;
}

/// Pure-Dart LAN `/24` subnet ESC/POS printer discovery & real-time status service.
class LanDiscoveryService {
  /// Returns local private IPv4 addresses detected on this device's active NICs.
  static Future<List<String>> detectLocalIpv4Addresses() =>
      impl.detectLocalIpv4AddressesImpl();

  /// Probes a single LAN thermal printer on TCP [port] (default `9100`) and queries
  /// real-time ESC/POS status (`DLE EOT 1`, plus `DLE EOT 2` / `DLE EOT 4` when supported).
  static Future<EscPosPrinterStatus> probePrinterStatus(
    String host, {
    int port = 9100,
    Duration connectTimeout = const Duration(milliseconds: 600),
    Duration readTimeout = const Duration(milliseconds: 350),
  }) =>
      impl.probePrinterStatusImpl(
        host,
        port: port,
        connectTimeout: connectTimeout,
        readTimeout: readTimeout,
      );

  /// Scans a `/24` local subnet for ESC/POS thermal printers listening on [port]
  /// (default `9100`) with bounded concurrency (default `24` concurrent sockets,
  /// `450ms` TCP connect timeout) and probes each discovered printer via `DLE EOT 1`.
  static Future<List<LanDiscoveredPrinter>> scanSubnet({
    String? subnetOrIp,
    int port = 9100,
    int maxConcurrency = 24,
    Duration connectTimeout = const Duration(milliseconds: 450),
    void Function(int scanned, int total)? onProgress,
  }) =>
      impl.scanSubnetImpl(
        subnetOrIp: subnetOrIp,
        port: port,
        maxConcurrency: maxConcurrency,
        connectTimeout: connectTimeout,
        onProgress: onProgress,
      );
}
