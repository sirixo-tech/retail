import 'lan_discovery_service.dart';

Future<List<String>> detectLocalIpv4AddressesImpl() async => const [];

Future<EscPosPrinterStatus> probePrinterStatusImpl(
  String host, {
  int port = 9100,
  Duration connectTimeout = const Duration(milliseconds: 600),
  Duration readTimeout = const Duration(milliseconds: 350),
}) async =>
    const EscPosPrinterStatus(reachable: false, online: false);

Future<List<LanDiscoveredPrinter>> scanSubnetImpl({
  String? subnetOrIp,
  int port = 9100,
  int maxConcurrency = 24,
  Duration connectTimeout = const Duration(milliseconds: 450),
  void Function(int scanned, int total)? onProgress,
}) async =>
    const [];
